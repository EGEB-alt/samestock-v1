import prisma from "../db.server";

type Graphql = (
  query: string,
  options?: { variables?: Record<string, unknown> },
) => Promise<{ json(): Promise<any> }>;

export type InventoryLevelSnapshot = {
  locationId: string;
  locationName: string;
  available: number;
  active: boolean;
};

export type ScannedVariant = {
  productId: string;
  productTitle: string;
  variantId: string;
  variantTitle: string;
  sku: string;
  inventoryItemId: string;
  tracked: boolean;
  levels: InventoryLevelSnapshot[];
};

export type DuplicateGroup = { sku: string; variants: ScannedVariant[] };

type InventoryItemNode = {
  id: string;
  tracked?: boolean;
  inventoryLevels?: {
    nodes?: {
      isActive: boolean;
      location: {
        id: string;
        name: string;
        isActive: boolean;
      };
      quantities?: {
        name: string;
        quantity: number;
      }[];
    }[];
  };
};

const VARIANT_PAGE_SIZE = 250;
const INVENTORY_NODE_CHUNK_SIZE = 10;
const INVENTORY_LEVELS_LIMIT = 20;

function chunkArray<T>(items: T[], size: number): T[][] {
  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    chunks.push(items.slice(i, i + size));
  }
  return chunks;
}

function extractLevels(node: InventoryItemNode | undefined): InventoryLevelSnapshot[] {
  return (node?.inventoryLevels?.nodes ?? []).map((level) => ({
    locationId: level.location.id,
    locationName: level.location.name,
    available:
      level.quantities?.find((quantity) => quantity.name === "available")?.quantity ?? 0,
    active: Boolean(level.isActive && level.location.isActive),
  }));
}

/** Exact, case-sensitive SKU matching is intentional: no fuzzy matching is safe for stock. */
export function buildDuplicateGroups(variants: ScannedVariant[]): DuplicateGroup[] {
  const bySku = new Map<string, ScannedVariant[]>();
  for (const variant of variants) {
    const sku = variant.sku.trim();
    if (!sku) continue;
    bySku.set(sku, [...(bySku.get(sku) ?? []), variant]);
  }
  return [...bySku.entries()]
    .filter(([, members]) => members.length > 1)
    .map(([sku, members]) => ({ sku, variants: members }));
}

export function groupStatus(group: DuplicateGroup): "SYNCED" | "MISMATCH" | "ERROR" {
  if (group.variants.some((variant) => !variant.tracked)) return "ERROR";

  const locationIds = new Set(
    group.variants.flatMap((variant) =>
      variant.levels.filter((level) => level.active).map((level) => level.locationId),
    ),
  );

  if (locationIds.size === 0) return "ERROR";

  for (const locationId of locationIds) {
    const quantities = group.variants.map(
      (variant) =>
        variant.levels.find((level) => level.active && level.locationId === locationId)
          ?.available,
    );
    // Same-SKU variants must be stocked at the same active location before syncing.
    if (quantities.some((quantity) => quantity === undefined)) return "ERROR";
    if (new Set(quantities).size > 1) return "MISMATCH";
  }

  return "SYNCED";
}

async function fetchVariantBasics(graphql: Graphql): Promise<ScannedVariant[]> {
  const allVariants: ScannedVariant[] = [];
  let cursor: string | null = null;
  let hasNextPage = true;

  while (hasNextPage) {
    const response = await graphql(
      `#graphql
        query SameStockVariantBasics($first: Int!, $cursor: String) {
          productVariants(first: $first, after: $cursor) {
            pageInfo {
              hasNextPage
              endCursor
            }
            nodes {
              id
              title
              sku
              product {
                id
                title
              }
              inventoryItem {
                id
                tracked
              }
            }
          }
        }
      `,
      { variables: { first: VARIANT_PAGE_SIZE, cursor } },
    );
    const result = await response.json();
    if (result.errors?.length) {
      throw new Error(result.errors.map((error: any) => error.message).join("; "));
    }

    const connection = result.data?.productVariants;
    for (const node of connection?.nodes ?? []) {
      if (!node.inventoryItem || !node.product) continue;
      allVariants.push({
        productId: node.product.id,
        productTitle: node.product.title,
        variantId: node.id,
        variantTitle: node.title,
        sku: node.sku ?? "",
        inventoryItemId: node.inventoryItem.id,
        tracked: Boolean(node.inventoryItem.tracked),
        levels: [],
      });
    }

    hasNextPage = connection?.pageInfo?.hasNextPage ?? false;
    cursor = connection?.pageInfo?.endCursor ?? null;
  }

  return allVariants;
}

async function fetchInventoryItemsByIds(
  graphql: Graphql,
  inventoryItemIds: string[],
): Promise<InventoryItemNode[]> {
  const uniqueIds = [...new Set(inventoryItemIds.filter(Boolean))];
  if (uniqueIds.length === 0) return [];

  const collectedNodes: InventoryItemNode[] = [];
  const chunks = chunkArray(uniqueIds, INVENTORY_NODE_CHUNK_SIZE);

  for (const ids of chunks) {
    const response = await graphql(
      `#graphql
        query SameStockGroupLevels($ids: [ID!]!, $levelsFirst: Int!) {
          nodes(ids: $ids) {
            ... on InventoryItem {
              id
              tracked
              inventoryLevels(first: $levelsFirst, includeInactive: false) {
                nodes {
                  isActive
                  location {
                    id
                    name
                    isActive
                  }
                  quantities(names: ["available"]) {
                    name
                    quantity
                  }
                }
              }
            }
          }
        }
      `,
      { variables: { ids, levelsFirst: INVENTORY_LEVELS_LIMIT } },
    );
    const result = await response.json();
    if (result.errors?.length) {
      throw new Error(result.errors.map((error: any) => error.message).join("; "));
    }

    for (const node of result.data?.nodes ?? []) {
      if (node?.id) {
        collectedNodes.push(node as InventoryItemNode);
      }
    }
  }

  return collectedNodes;
}

export async function getGroupInventory(
  graphql: Graphql,
  group: { members: { inventoryItemId: string }[] },
): Promise<InventoryItemNode[]> {
  return fetchInventoryItemsByIds(
    graphql,
    group.members.map((member) => member.inventoryItemId),
  );
}

export async function refreshGroupStatus(
  graphql: Graphql,
  shopId: string,
  skuGroupId: string,
): Promise<"SYNCED" | "MISMATCH" | "ERROR"> {
  const group = await prisma.skuGroup.findFirst({
    where: { id: skuGroupId, shopId },
    include: { members: true },
  });

  if (!group) {
    throw new Error("SKU group not found.");
  }

  const nodes = await getGroupInventory(graphql, group);
  const nodeById = new Map<string, InventoryItemNode>(
    nodes.map((node) => [node.id, node]),
  );

  const variants: ScannedVariant[] = group.members.map((member) => {
    const itemNode = nodeById.get(member.inventoryItemId);
    return {
      productId: member.productId,
      productTitle: member.productTitle,
      variantId: member.variantId,
      variantTitle: member.variantTitle,
      sku: group.sku,
      inventoryItemId: member.inventoryItemId,
      tracked: itemNode
        ? typeof itemNode.tracked === "boolean"
          ? itemNode.tracked
          : member.tracked
        : false,
      levels: extractLevels(itemNode),
    };
  });

  const status =
    variants.length < 2
      ? "ERROR"
      : groupStatus({
          sku: group.sku,
          variants,
        });

  await prisma.skuGroup.update({
    where: { id: group.id },
    data: { status },
  });

  return status;
}

export async function scanStore(graphql: Graphql, shopDomain: string) {
  // Stage 1: Fetch lightweight variant metadata without nested inventoryLevels.
  const basicVariants = await fetchVariantBasics(graphql);
  const candidateGroups = buildDuplicateGroups(basicVariants);

  // Stage 2: Fetch inventoryLevels only for inventory items belonging to duplicate SKU groups.
  const duplicateItemIds = candidateGroups.flatMap((group) =>
    group.variants.map((variant) => variant.inventoryItemId),
  );
  const inventoryNodes = await fetchInventoryItemsByIds(graphql, duplicateItemIds);
  const nodeById = new Map<string, InventoryItemNode>(
    inventoryNodes.map((node) => [node.id, node]),
  );

  const groups: DuplicateGroup[] = candidateGroups.map((group) => ({
    sku: group.sku,
    variants: group.variants.map((variant) => {
      const itemNode = nodeById.get(variant.inventoryItemId);
      return {
        ...variant,
        tracked: itemNode
          ? typeof itemNode.tracked === "boolean"
            ? itemNode.tracked
            : variant.tracked
          : false,
        levels: extractLevels(itemNode),
      };
    }),
  }));

  const shop = await prisma.shop.upsert({
    where: { domain: shopDomain },
    create: { domain: shopDomain },
    update: {},
  });

  const scannedSkus = new Set(groups.map((group) => group.sku));
  const groupStatuses = new Map<string, "SYNCED" | "MISMATCH" | "ERROR">(
    groups.map((group) => [group.sku, groupStatus(group)]),
  );

  await prisma.$transaction(async (tx) => {
    /*
     * Clear the current membership snapshot first.
     *
     * inventoryItemId is globally unique in SkuGroupMember.
     * If a variant changes SKU and moves from one group to another,
     * removing all existing memberships for this shop first prevents
     * a unique-constraint collision.
     */
    const existingGroups = await tx.skuGroup.findMany({
      where: { shopId: shop.id },
      select: { id: true },
    });

    if (existingGroups.length > 0) {
      await tx.skuGroupMember.deleteMany({
        where: {
          skuGroupId: {
            in: existingGroups.map((group) => group.id),
          },
        },
      });
    }

    /*
     * Rebuild the current duplicate-SKU snapshot.
     */
    for (const group of groups) {
      const status = groupStatuses.get(group.sku) ?? "ERROR";

      const savedGroup = await tx.skuGroup.upsert({
        where: {
          shopId_sku: {
            shopId: shop.id,
            sku: group.sku,
          },
        },
        create: {
          shopId: shop.id,
          sku: group.sku,
          status,
          enabled: false,
        },
        update: {
          status,
          enabled: false,
        },
      });

      await tx.skuGroupMember.createMany({
        data: group.variants.map((variant) => ({
          skuGroupId: savedGroup.id,
          productId: variant.productId,
          productTitle: variant.productTitle,
          variantId: variant.variantId,
          variantTitle: variant.variantTitle,
          inventoryItemId: variant.inventoryItemId,
          tracked: variant.tracked,
        })),
      });
    }

    /*
     * Keep old groups for audit/history, but hide groups whose SKU
     * is no longer duplicated.
     */
    if (scannedSkus.size > 0) {
      await tx.skuGroup.updateMany({
        where: {
          shopId: shop.id,
          sku: {
            notIn: [...scannedSkus],
          },
        },
        data: {
          enabled: false,
          status: "DISABLED",
        },
      });
    } else {
      await tx.skuGroup.updateMany({
        where: {
          shopId: shop.id,
        },
        data: {
          enabled: false,
          status: "DISABLED",
        },
      });
    }
  });

  const syncedCount = [...groupStatuses.values()].filter(
    (status) => status === "SYNCED",
  ).length;

  return {
    scannedVariantCount: basicVariants.length,
    duplicateGroupCount: groups.length,
    syncedCount,
    attentionCount: groups.length - syncedCount,
  };
}
