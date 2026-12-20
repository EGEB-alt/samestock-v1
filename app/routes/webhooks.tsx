import type { ActionFunctionArgs } from "react-router";
import { authenticate } from "../shopify.server";
import prisma from "../db.server";

export const action = async ({ request }: ActionFunctionArgs) => {
  const { topic, shop } = await authenticate.webhook(request);

  switch (topic) {
    case "APP_UNINSTALLED":
      await prisma.session.deleteMany({ where: { shop } });
      await prisma.shop.deleteMany({ where: { domain: shop } });
      break;

    case "CUSTOMERS_DATA_REQUEST":
    case "CUSTOMERS_REDACT":
      // SameStock does not store customer-specific data.
      break;

    case "SHOP_REDACT":
      await prisma.session.deleteMany({ where: { shop } });
      await prisma.shop.deleteMany({ where: { domain: shop } });
      break;

    default:
      throw new Response("Unhandled webhook topic", {
        status: 404,
      });
  }

  return new Response(null, { status: 200 });
};
