import { useState, type FormEvent } from "react";
import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import { useFetcher, useLoaderData } from "react-router";
import {
  Banner,
  BlockStack,
  Button,
  Card,
  Divider,
  InlineStack,
  Layout,
  Page,
  Text,
  TextField,
} from "@shopify/polaris";
import { authenticate } from "../../shopify.server";
import prisma from "../../db.server";
import { formatDateTime } from "../../lib/dateUtils";
import {
  getGroupInventory,
  refreshGroupStatus,
} from "../../services/sku-groups.server";
import { syncGroupLocation } from "../../services/sync.server";

const NON_NEGATIVE_INTEGER_PATTERN = /^\d+$/;

export const loader = async ({ request, params }: LoaderFunctionArgs) => {
  const { admin, session } = await authenticate.admin(request);
  const groupId = params.groupId;

  if (!groupId) {
    throw new Response("SKU group not found. Scan the store first.", {
      status: 404,
    });
  }

  const shop = await prisma.shop.findUnique({
    where: { domain: session.shop },
  });
  const group = shop
    ? await prisma.skuGroup.findFirst({
        where: { id: groupId, shopId: shop.id },
        include: { members: true },
      })
    : null;

  if (!shop || !group) {
    throw new Response("SKU group not found. Scan the store first.", {
      status: 404,
    });
  }

  const nodes = await getGroupInventory(admin.graphql, group);
  const inventoryByMember = Object.fromEntries(
    nodes.filter(Boolean).map((node) => [
      node.id,
      (node.inventoryLevels?.nodes ?? [])
        .filter((level) => level.isActive && level.location.isActive)
        .map((level) => ({
          locationId: level.location.id,
          locationName: level.location.name,
          quantity:
            level.quantities?.find((item) => item.name === "available")
              ?.quantity ?? 0,
        })),
    ]),
  );

  const historyRecords = await prisma.syncEvent.findMany({
    where: { skuGroupId: group.id },
    orderBy: { createdAt: "desc" },
    take: 10,
  });

  const history = historyRecords.map((event) => ({
    id: event.id,
    status: event.status,
    oldQuantity: event.oldQuantity,
    newQuantity: event.newQuantity,
    createdAt: event.createdAt.toISOString(),
  }));

  return { group, inventoryByMember, history };
};

export const action = async ({ request, params }: ActionFunctionArgs) => {
  const { admin, session } = await authenticate.admin(request);
  const groupId = params.groupId;

  if (!groupId) {
    return Response.json({ error: "SKU group not found." }, { status: 404 });
  }

  const shop = await prisma.shop.findUnique({
    where: { domain: session.shop },
  });
  const group = shop
    ? await prisma.skuGroup.findFirst({
        where: { id: groupId, shopId: shop.id },
        include: { members: true },
      })
    : null;

  if (!shop || !group || group.members.length === 0) {
    return Response.json({ error: "SKU group not found." }, { status: 404 });
  }

  const data = await request.formData();
  const intent = String(data.get("intent") ?? "");

  try {
    if (intent === "syncLocation") {
      const locationId = String(data.get("locationId") ?? "").trim();
      const rawQuantity = String(data.get("quantity") ?? "").trim();

      if (!NON_NEGATIVE_INTEGER_PATTERN.test(rawQuantity)) {
        throw new Error(
          "Enter a whole-number inventory quantity of 0 or more.",
        );
      }

      const quantity = Number(rawQuantity);
      if (!locationId || !Number.isSafeInteger(quantity) || quantity < 0) {
        throw new Error(
          "Enter a whole-number inventory quantity of 0 or more.",
        );
      }

      // This is the merchant's explicit approval of the chosen starting quantity.
      await syncGroupLocation(admin.graphql, {
        shopId: shop.id,
        skuGroupId: group.id,
        sourceInventoryItemId: group.members[0].inventoryItemId,
        locationId,
        quantity,
        skipSource: false,
      });

      // Refresh only this group's live status instead of rescanning the entire store.
      await refreshGroupStatus(admin.graphql, shop.id, group.id);

      return Response.json({
        success: true,
        message: "Inventory synchronized for this location.",
      });
    }

    throw new Error("Unknown action.");
  } catch (error) {
    return Response.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Could not update inventory.",
      },
      { status: 400 },
    );
  }
};

export default function SkuGroupDetail() {
  const { group, inventoryByMember, history } = useLoaderData<typeof loader>();
  const mutation = useFetcher<{
    success?: boolean;
    message?: string;
    error?: string;
  }>();

  const [quantitiesByLocation, setQuantitiesByLocation] = useState<
    Record<string, string>
  >({});
  const [errorsByLocation, setErrorsByLocation] = useState<
    Record<string, string | undefined>
  >({});

  const activeLocations = new Map<string, string>();
  Object.values(inventoryByMember)
    .flat()
    .forEach((level) =>
      activeLocations.set(level.locationId, level.locationName),
    );

  const everyVariantTracked = group.members.every((member) => member.tracked);

  function handleQuantityChange(locationId: string, value: string) {
    setQuantitiesByLocation((prev) => ({
      ...prev,
      [locationId]: value,
    }));

    const trimmed = value.trim();
    if (trimmed === "") {
      setErrorsByLocation((prev) => ({ ...prev, [locationId]: undefined }));
      return;
    }

    if (!NON_NEGATIVE_INTEGER_PATTERN.test(trimmed)) {
      setErrorsByLocation((prev) => ({
        ...prev,
        [locationId]: "Enter a whole-number inventory quantity of 0 or more.",
      }));
      return;
    }

    setErrorsByLocation((prev) => ({ ...prev, [locationId]: undefined }));
  }

  function handleLocationSubmit(
    event: FormEvent<HTMLFormElement>,
    locationId: string,
  ) {
    const rawValue = (quantitiesByLocation[locationId] ?? "").trim();
    if (!NON_NEGATIVE_INTEGER_PATTERN.test(rawValue)) {
      event.preventDefault();
      setErrorsByLocation((prev) => ({
        ...prev,
        [locationId]: "Enter a whole-number inventory quantity of 0 or more.",
      }));
      return;
    }

    setErrorsByLocation((prev) => ({ ...prev, [locationId]: undefined }));
  }

  return (
    <Page
      title={`SKU: ${group.sku}`}
      backAction={{ content: "SameStock", url: "/app" }}
    >
      <Layout>
        {mutation.data?.error && (
          <Layout.Section>
            <Banner tone="critical" title="Inventory wasn't changed">
              <p>{mutation.data.error}</p>
            </Banner>
          </Layout.Section>
        )}

        {mutation.data?.success && (
          <Layout.Section>
            <Banner tone="success" title="Done">
              <p>{mutation.data.message}</p>
            </Banner>
          </Layout.Section>
        )}

        <Layout.Section>
          <Card>
            <BlockStack gap="300">
              <Text as="h2" variant="headingMd">
                {group.members.length} variants share this SKU
              </Text>

              <Text as="p" tone="subdued">
                SameStock syncs exact SKU matches independently at each Shopify
                location.
              </Text>

              <Divider />

              {group.members.map((member) => (
                <BlockStack key={member.id} gap="100">
                  <Text as="p" fontWeight="bold">
                    {member.productTitle}
                  </Text>

                  <Text as="p" tone="subdued">
                    {member.variantTitle}{" "}
                    {!member.tracked && "· Inventory isn't tracked"}
                  </Text>

                  {(inventoryByMember[member.inventoryItemId] ?? []).map(
                    (level) => (
                      <Text key={level.locationId} as="p">
                        {level.locationName}: {level.quantity}
                      </Text>
                    ),
                  )}
                </BlockStack>
              ))}
            </BlockStack>
          </Card>
        </Layout.Section>

        <Layout.Section>
          <Card>
            <BlockStack gap="300">
              <Text as="h2" variant="headingMd">
                Choose starting inventory
              </Text>

              <Text as="p" tone="subdued">
                Nothing changes until you choose a quantity below. This updates
                only the selected Shopify location.
              </Text>

              {!everyVariantTracked && (
                <Banner tone="warning" title="Inventory isn't tracked">
                  <p>
                    Enable inventory tracking for every variant before syncing
                    this group.
                  </p>
                </Banner>
              )}

              {Array.from(activeLocations.entries()).map(
                ([locationId, locationName]) => (
                  <mutation.Form
                    method="post"
                    key={locationId}
                    onSubmit={(event) =>
                      handleLocationSubmit(event, locationId)
                    }
                  >
                    <input type="hidden" name="intent" value="syncLocation" />
                    <input type="hidden" name="locationId" value={locationId} />

                    <InlineStack gap="300" blockAlign="end" wrap>
                      <TextField
                        label={`${locationName} quantity`}
                        name="quantity"
                        type="number"
                        inputMode="numeric"
                        min={0}
                        step={1}
                        autoComplete="off"
                        value={quantitiesByLocation[locationId] ?? ""}
                        onChange={(value) =>
                          handleQuantityChange(locationId, value)
                        }
                        error={errorsByLocation[locationId]}
                        disabled={
                          !everyVariantTracked || mutation.state !== "idle"
                        }
                      />

                      <Button
                        submit
                        loading={mutation.state !== "idle"}
                        disabled={
                          !everyVariantTracked || mutation.state !== "idle"
                        }
                      >
                        Sync inventory
                      </Button>
                    </InlineStack>
                  </mutation.Form>
                ),
              )}

              {activeLocations.size === 0 && (
                <Text as="p" tone="critical">
                  These variants aren't stocked at the same active location.
                  Review Shopify inventory locations before syncing.
                </Text>
              )}
            </BlockStack>
          </Card>
        </Layout.Section>

        <Layout.Section>
          <Card>
            <BlockStack gap="200">
              <Text as="h2" variant="headingMd">
                Sync history
              </Text>

              {history.length === 0 ? (
                <Text as="p" tone="subdued">
                  No inventory updates yet.
                </Text>
              ) : (
                history.map((event) => (
                  <Text as="p" key={event.id}>
                    {event.status} · {event.oldQuantity ?? "—"} →{" "}
                    {event.newQuantity} · {formatDateTime(event.createdAt)}
                  </Text>
                ))
              )}
            </BlockStack>
          </Card>
        </Layout.Section>
      </Layout>
    </Page>
  );
}
