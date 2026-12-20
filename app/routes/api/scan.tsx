import { type ActionFunctionArgs, type LoaderFunctionArgs } from "react-router";
import { authenticate } from "../../shopify.server";
import { scanStore } from "../../services/sku-groups.server";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  return Response.json({ status: "ok" });
};

export const action = async ({ request }: ActionFunctionArgs) => {
  const { admin, session } = await authenticate.admin(request);
  
  if (request.method !== 'POST') {
    return Response.json({ error: 'Method not allowed' }, { status: 405 });
  }

  try {
    const scanResult = await scanStore(admin.graphql, session.shop);
    return Response.json(scanResult);
  } catch (error: any) {
    console.error("SameStock scan failed:", error);
    return Response.json({ error: error.message || "Scan failed" }, { status: 500 });
  }
};
