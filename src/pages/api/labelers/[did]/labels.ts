import type { NextApiRequest, NextApiResponse } from "next";
import type { At } from "@atcute/client/lexicons";
import { getLabelerLabels, type LabelDefinition } from "@/data/get-labelers";

type Response = LabelDefinition[] | { error: string };

export default async function handler(
  req: NextApiRequest,
  res: NextApiResponse<Response>
) {
  const { did } = req.query;

  if (typeof did !== "string" || !did.startsWith("did:")) {
    return res.status(400).json({ error: "Expected a did" });
  }

  try {
    const labels = await getLabelerLabels(did as At.DID);

    // Label definitions change rarely, so let the CDN serve repeat opens.
    res.setHeader(
      "Cache-Control",
      "public, s-maxage=86400, stale-while-revalidate=604800"
    );

    return res.status(200).json(labels);
  } catch {
    return res.status(502).json({ error: "Could not load labels" });
  }
}
