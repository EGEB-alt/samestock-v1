import { randomUUID } from "node:crypto";
import prisma from "../db.server";

type Graphql = (query: string, options?: { variables?: Record<string, unknown> }) => Promise<{ json(): Promise<any> }>;

type SyncTarget = {
  shopId: string;
  skuGroupId: string;
  sourceInventoryItemId: string;
  targetInventoryItemId: string;
  locationId: string;
  quantity: number;
};

async function currentAvailable(graphql: Graphql, inventoryItemId: string, locationId: string): Promise<number | null> {
  const response = await graphql(
    `#graphql
      query SameStockCurrentLevel($inventoryItemId: ID!, $locationId: ID!) {
        inventoryItem(id: $inventoryItemId) {
          inventoryLevel(locationId: $locationId) {
            isActive
            quantities(names: ["available"]) { name quantity }
          }
        }
      }
    `,
    { variables: { inventoryItemId, locationId } },
  );
  const result = await response.json();
  if (result.errors?.length) throw new Error(result.errors.map((error: any) => error.message).join("; "));
  const level = result.data?.inventoryItem?.inventoryLevel;
  if (!level?.isActive) return null;
  return level.quantities?.find((entry: any) => entry.name === "available")?.quantity ?? 0;
}

async function recordEvent(target: SyncTarget, oldQuantity: number | null, status: string, errorMessage?: string) {
  return prisma.syncEvent.create({
    data: {
      shopId: target.shopId,
      skuGroupId: target.skuGroupId,
      locationId: target.locationId,
      sourceInventoryItemId: target.sourceInventoryItemId,
      targetInventoryItemId: target.targetInventoryItemId,
      oldQuantity,
      newQuantity: target.quantity,
      status,
      idempotencyKey: randomUUID(),
      errorMessage,
    },
  });
}

/**
 * Writes only if the current quantity differs. The compare value makes the write
 * fail safely if Shopify's inventory changed between the read and mutation.
 */
export async function setAvailableQuantity(graphql: Graphql, target: SyncTarget) {
  const current = await currentAvailable(graphql, target.targetInventoryItemId, target.locationId);
  if (current === null) return recordEvent(target, null, "SKIPPED", "Inventory item is not active at this location.");
  if (current === target.quantity) return recordEvent(target, current, "SKIPPED");

  const event = await recordEvent(target, current, "PENDING");
  try {
    const response = await graphql(
      `#graphql
        mutation SameStockSetQuantity($input: InventorySetQuantitiesInput!, $idempotencyKey: String!) {
          inventorySetQuantities(input: $input) @idempotent(key: $idempotencyKey) {
            inventoryAdjustmentGroup { changes { name delta quantityAfterChange } }
            userErrors { code field message }
          }
        }
      `,
      {
        variables: {
          input: {
            name: "available",
            reason: "correction",
            referenceDocumentUri: `samestock://sync-events/${event.id}`,
            quantities: [{
              inventoryItemId: target.targetInventoryItemId,
              locationId: target.locationId,
              quantity: target.quantity,
              changeFromQuantity: current,
            }],
          },
          idempotencyKey: event.idempotencyKey,
        },
      },
    );
    const result = await response.json();
    const errors = result.errors ?? result.data?.inventorySetQuantities?.userErrors ?? [];
    if (errors.length) throw new Error(errors.map((error: any) => error.message).join("; "));
    return prisma.syncEvent.update({ where: { id: event.id }, data: { status: "SUCCESS" } });
  } catch (error) {
    await prisma.syncEvent.update({
      where: { id: event.id },
      data: { status: "FAILED", errorMessage: error instanceof Error ? error.message : "Unknown Shopify API error" },
    });
    throw error;
  }
}

export async function syncGroupLocation(
  graphql: Graphql,
  args: { shopId: string; skuGroupId: string; sourceInventoryItemId: string; locationId: string; quantity: number; skipSource?: boolean },
) {
  const group = await prisma.skuGroup.findFirst({
    where: { id: args.skuGroupId, shopId: args.shopId },
    include: { members: true },
  });
  if (!group) throw new Error("SKU group not found.");
  if (group.members.some((member) => !member.tracked)) throw new Error("Every variant must have inventory tracking enabled before it can sync.");

  // Preflight every member before the first write. A location mismatch is a
  // review problem, never a reason to partially synchronize a group.
  const activeAtLocation = await Promise.all(group.members.map(async (member) => ({
    inventoryItemId: member.inventoryItemId,
    quantity: await currentAvailable(graphql, member.inventoryItemId, args.locationId),
  })));
  if (activeAtLocation.some((item) => item.quantity === null)) {
    throw new Error("These variants aren't stocked at the same active location. Review their Shopify inventory locations before syncing.");
  }

  try {
    const results = [];
    for (const member of group.members) {
      if (args.skipSource !== false && member.inventoryItemId === args.sourceInventoryItemId) continue;
      results.push(await setAvailableQuantity(graphql, {
        shopId: args.shopId,
        skuGroupId: group.id,
        sourceInventoryItemId: args.sourceInventoryItemId,
        targetInventoryItemId: member.inventoryItemId,
        locationId: args.locationId,
        quantity: args.quantity,
      }));
    }
    const failed = results.some((result) => result.status === "FAILED");
    await prisma.skuGroup.update({ where: { id: group.id }, data: { status: failed ? "ERROR" : "SYNCED" } });
    return results;
  } catch (error) {
    await prisma.skuGroup.update({ where: { id: group.id }, data: { status: "ERROR" } });
    throw error;
  }
}
