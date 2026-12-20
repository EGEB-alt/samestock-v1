import type { LoaderFunctionArgs } from "react-router";
import { Link, useFetcher, useLoaderData } from "react-router";
import {
  Badge,
  Banner,
  BlockStack,
  Button,
  Card,
  EmptyState,
  InlineStack,
  Layout,
  Page,
  Text,
} from "@shopify/polaris";

import { authenticate } from "../../shopify.server";
import prisma from "../../db.server";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session } = await authenticate.admin(request);

  const shop = await prisma.shop.findUnique({
    where: { domain: session.shop },
  });

  const groups = shop
    ? await prisma.skuGroup.findMany({
        where: {
          shopId: shop.id,
          status: { not: "DISABLED" },
        },
        include: {
          members: true,
        },
        orderBy: [
          { status: "asc" },
          { sku: "asc" },
        ],
      })
    : [];

  return {
    groups,
    counts: {
      total: groups.length,
      synced: groups.filter((group) => group.status === "SYNCED").length,
      attention: groups.filter(
        (group) => group.status === "MISMATCH" || group.status === "ERROR",
      ).length,
    },
  };
};

function statusBadge(status: string) {
  if (status === "SYNCED") {
    return <Badge tone="success">Synced</Badge>;
  }

  if (status === "MISMATCH") {
    return <Badge tone="attention">Inventory mismatch</Badge>;
  }

  if (status === "ERROR") {
    return <Badge tone="critical">Needs review</Badge>;
  }

  return <Badge>Review</Badge>;
}

export default function SameStockDashboard() {
  const { groups, counts } = useLoaderData<typeof loader>();

  const scan = useFetcher<{
    scannedVariantCount?: number;
    duplicateGroupCount?: number;
    error?: string;
  }>();

  const scanning = scan.state !== "idle";

  return (
    <Page
      title="SameStock"
      subtitle="Find and synchronize products that share the same SKU."
      primaryAction={{
        content: scanning ? "Scanning store…" : "Scan store",
        onAction: () =>
          scan.submit(null, {
            method: "post",
            action: "/api/scan",
          }),
        loading: scanning,
      }}
    >
      <Layout>
        {scan.data?.error && (
          <Layout.Section>
            <Banner tone="critical" title="Scan failed">
              <p>{scan.data.error}</p>
            </Banner>
          </Layout.Section>
        )}

        {scan.data?.duplicateGroupCount !== undefined && (
          <Layout.Section>
            <Banner tone="success" title="Scan complete">
              <p>
                Checked {scan.data.scannedVariantCount} variants and found{" "}
                {scan.data.duplicateGroupCount} duplicate SKU groups.
              </p>
            </Banner>
          </Layout.Section>
        )}

        <Layout.Section>
          <Card>
            <BlockStack gap="300">
              <Text as="h2" variant="headingMd">
                Store status
              </Text>

              <InlineStack gap="400" wrap>
                <Text as="p" variant="bodyMd">
                  <strong>{counts.total}</strong> duplicate SKU groups
                </Text>

                <Text as="p" variant="bodyMd">
                  <strong>{counts.synced}</strong> synced groups
                </Text>

                <Text as="p" variant="bodyMd">
                  <strong>{counts.attention}</strong> need attention
                </Text>
              </InlineStack>
            </BlockStack>
          </Card>
        </Layout.Section>

        <Layout.Section>
          {groups.length === 0 ? (
            <Card>
              <EmptyState
                heading="No duplicate SKU groups found"
                action={{
                  content: "Scan my store",
                  onAction: () =>
                    scan.submit(null, {
                      method: "post",
                      action: "/api/scan",
                    }),
                }}
                image="https://cdn.shopify.com/s/files/1/0262/4071/2726/files/emptystate-files.png"
              >
                <p>
                  SameStock only helps when two or more variants intentionally
                  use the exact same SKU.
                </p>
              </EmptyState>
            </Card>
          ) : (
            <BlockStack gap="300">
              {groups.map((group) => (
                <Card key={group.id}>
                  <BlockStack gap="300">
                    <InlineStack align="space-between" blockAlign="center">
                      <BlockStack gap="100">
                        <Text as="h2" variant="headingMd">
                          SKU: {group.sku}
                        </Text>

                        <Text as="p" tone="subdued">
                          {group.members.length} variants share this SKU
                        </Text>
                      </BlockStack>

                      {statusBadge(group.status)}
                    </InlineStack>

                    {group.members.slice(0, 3).map((member) => (
                      <Text as="p" key={member.id}>
                        {member.productTitle} · {member.variantTitle}
                      </Text>
                    ))}

                    <InlineStack align="end">
                      <Link to={`/app/groups/${encodeURIComponent(group.id)}`}>
                        <Button>
                          {group.status === "MISMATCH"
                            ? "Resolve"
                            : "View group"}
                        </Button>
                      </Link>
                    </InlineStack>
                  </BlockStack>
                </Card>
              ))}
            </BlockStack>
          )}
        </Layout.Section>
      </Layout>
    </Page>
  );
}
