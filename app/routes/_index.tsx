import { useState, type FormEvent } from "react";
import { type LoaderFunctionArgs, redirect } from "react-router";
import {
  BlockStack,
  Button,
  Card,
  FormLayout,
  Layout,
  List,
  Page,
  Text,
  TextField,
} from "@shopify/polaris";

const SHOP_DOMAIN_PATTERN = /^[a-z0-9][a-z0-9-]*\.myshopify\.com$/;

function normalizeShopDomain(raw: string): string {
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, "")
    .replace(/\/.*$/, "");

  if (!cleaned) return "";
  return cleaned.includes(".") ? cleaned : `${cleaned}.myshopify.com`;
}

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const url = new URL(request.url);
  if (url.searchParams.get("shop")) {
    throw redirect(`/app?${url.searchParams.toString()}`);
  }
  return null;
};

export default function IndexPage() {
  const [shopInput, setShopInput] = useState("");
  const [shopError, setShopError] = useState<string | undefined>(undefined);

  const normalizedShop = normalizeShopDomain(shopInput);

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    if (!SHOP_DOMAIN_PATTERN.test(normalizedShop)) {
      event.preventDefault();
      setShopError(
        "Enter a valid Shopify store domain (for example, your-store.myshopify.com).",
      );
      return;
    }

    setShopError(undefined);
  }

  return (
    <Page
      title="SameStock"
      subtitle="Manual location-based inventory synchronization for duplicate SKUs on Shopify."
    >
      <Layout>
        <Layout.Section>
          <Card>
            <BlockStack gap="400">
              <BlockStack gap="200">
                <Text as="h2" variant="headingMd">
                  Keep intentionally duplicated SKUs aligned across products
                </Text>
                <Text as="p" tone="subdued">
                  SameStock scans your Shopify catalog for exact, case-sensitive
                  duplicate SKUs and lets you manually align available inventory
                  at each Shopify location with compare-and-set protection.
                </Text>
              </BlockStack>

              <List>
                <List.Item>
                  Detects exact SKU matches across multiple product variants
                  without modifying stock during scans.
                </List.Item>
                <List.Item>
                  Synchronizes inventory only when you choose a location and
                  starting quantity.
                </List.Item>
                <List.Item>
                  Records every write, skip, and error in an auditable sync
                  history.
                </List.Item>
              </List>
            </BlockStack>
          </Card>
        </Layout.Section>

        <Layout.Section>
          <Card>
            <BlockStack gap="300">
              <Text as="h2" variant="headingMd">
                Sign in with your Shopify store
              </Text>

              <form method="get" action="/auth/login" onSubmit={handleSubmit}>
                <input type="hidden" name="shop" value={normalizedShop} />
                <FormLayout>
                  <TextField
                    label="Shopify store domain"
                    placeholder="your-store.myshopify.com"
                    helpText="Enter your .myshopify.com domain to install or open SameStock."
                    value={shopInput}
                    onChange={(value) => {
                      setShopInput(value);
                      if (shopError) setShopError(undefined);
                    }}
                    error={shopError}
                    autoComplete="off"
                  />

                  <Button submit variant="primary">
                    Continue to Shopify
                  </Button>
                </FormLayout>
              </form>
            </BlockStack>
          </Card>
        </Layout.Section>
      </Layout>
    </Page>
  );
}
