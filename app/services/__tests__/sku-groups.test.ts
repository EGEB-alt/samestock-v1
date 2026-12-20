import { describe, expect, it } from "vitest";
import {
  buildDuplicateGroups,
  groupStatus,
  type ScannedVariant,
} from "../sku-groups.server";

const variant = (
  id: string,
  sku: string,
  quantity: number,
  locationId = "location-1",
): ScannedVariant => ({
  productId: `product-${id}`,
  productTitle: `Product ${id}`,
  variantId: `variant-${id}`,
  variantTitle: "Default",
  sku,
  inventoryItemId: `item-${id}`,
  tracked: true,
  levels: [
    {
      locationId,
      locationName: "Main warehouse",
      available: quantity,
      active: true,
    },
  ],
});

describe("SameStock SKU groups", () => {
  it("groups only exact duplicate SKUs and ignores empty SKU values", () => {
    const groups = buildDuplicateGroups([
      variant("a", "CASE-BLK", 14),
      variant("b", "CASE-BLK", 14),
      variant("c", "case-blk", 14),
      variant("d", "", 14),
    ]);

    expect(groups).toHaveLength(1);
    expect(groups[0].sku).toBe("CASE-BLK");
    expect(groups[0].variants.map((item) => item.variantId)).toEqual([
      "variant-a",
      "variant-b",
    ]);
  });

  it("reports an inventory mismatch without choosing a quantity", () => {
    const group = {
      sku: "TEST-002",
      variants: [
        variant("a", "TEST-002", 13),
        variant("b", "TEST-002", 24),
        variant("c", "TEST-002", 7),
      ],
    };
    expect(groupStatus(group)).toBe("MISMATCH");
  });

  it("keeps locations independent and flags a missing active location", () => {
    const a = variant("a", "TEST-003", 10, "mersin");
    a.levels.push({
      locationId: "istanbul",
      locationName: "Istanbul",
      available: 25,
      active: true,
    });
    const b = variant("b", "TEST-003", 10, "mersin");
    b.levels.push({
      locationId: "istanbul",
      locationName: "Istanbul",
      available: 25,
      active: true,
    });
    expect(groupStatus({ sku: "TEST-003", variants: [a, b] })).toBe("SYNCED");

    b.levels.pop();
    expect(groupStatus({ sku: "TEST-003", variants: [a, b] })).toBe("ERROR");
  });

  it("flags an error when any variant has tracked=false", () => {
    const a = variant("a", "TEST-004", 10);
    const b = { ...variant("b", "TEST-004", 10), tracked: false };

    expect(groupStatus({ sku: "TEST-004", variants: [a, b] })).toBe("ERROR");
  });

  it("flags an error when variants have no active inventory locations", () => {
    const emptyA = { ...variant("a", "TEST-005", 10), levels: [] };
    const emptyB = { ...variant("b", "TEST-005", 10), levels: [] };

    expect(groupStatus({ sku: "TEST-005", variants: [emptyA, emptyB] })).toBe(
      "ERROR",
    );

    const inactiveA = {
      ...variant("a", "TEST-006", 10),
      levels: [
        {
          locationId: "location-1",
          locationName: "Main warehouse",
          available: 10,
          active: false,
        },
      ],
    };
    const inactiveB = {
      ...variant("b", "TEST-006", 10),
      levels: [
        {
          locationId: "location-1",
          locationName: "Main warehouse",
          available: 10,
          active: false,
        },
      ],
    };

    expect(
      groupStatus({ sku: "TEST-006", variants: [inactiveA, inactiveB] }),
    ).toBe("ERROR");
  });
});
