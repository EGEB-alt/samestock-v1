# SameStock

SameStock is a focused Shopify app for merchants who intentionally reuse an exact SKU across multiple variants. It keeps the available inventory of those variants aligned, per Shopify location.

## MVP behavior

- Scans all product variants through the GraphQL Admin API using a cost-safe two-stage scan.
- Finds only exact, case-sensitive duplicate SKUs; blank SKU values are ignored.
- Never changes stock after a scan. A merchant must choose a starting quantity for a specific location.
- Uses `inventorySetQuantities` with `changeFromQuantity` compare-and-set protection and Shopify's required `@idempotent` key.
- Applies a merchant-selected quantity manually to every tracked member at one Shopify location.
- Reads the current target quantity before every write and uses compare-and-set protection to avoid blind overwrites.
- Stores each write, skip, or failure as a sync event.

Automatic inventory synchronization and billing are intentionally outside this manual-sync v1.

## Local development

1. Configure Shopify credentials, a deployment URL, and `DATABASE_URL` for PostgreSQL without committing secrets.
2. Run `npm install`.
3. Run `npm run setup` to generate Prisma and apply the PostgreSQL schema.
4. Use `shopify app dev` with a development store. The app needs `read_products`, `read_inventory`, `read_locations`, and `write_inventory`.

## Verification

```sh
npm run lint
npm test
npm run build
```
