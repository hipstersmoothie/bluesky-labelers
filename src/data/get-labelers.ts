import "@atcute/bluesky/lexicons";

import { simpleFetchHandler, XRPC } from "@atcute/client";
import type { AppBskyLabelerDefs, At } from "@atcute/client/lexicons";
import { RichText, AtpAgent } from "@atproto/api";

const agent = new AtpAgent({ service: "https://example.com" });

/**
 * How many label definitions each card ships in the page payload. The rest are
 * fetched from /api/labelers/[did]/labels when the reader opens "Show All".
 *
 * Inlining every definition put the prerendered page over Vercel's 4.5 MB
 * function response limit, which made every ISR revalidation fail silently and
 * left a stale page cached indefinitely.
 */
export const VISIBLE_LABEL_COUNT = 8;

const chunked = <T>(arr: T[], size: number): T[][] => {
  const chunks: T[][] = [];

  for (let i = 0, il = arr.length; i < il; i += size) {
    chunks.push(arr.slice(i, i + size));
  }

  return chunks;
};

export type DescriptionSegment =
  | { type: "text"; text: string }
  | { type: "link"; uri: string; text: string }
  | { type: "mention"; did: string; text: string };

export interface LabelDefinition {
  identifier: string;
  name: string;
  description: string;
}

export interface Labeler {
  uri: string;
  likeCount: number;
  creator: {
    did: string;
    handle: string;
    displayName: string | null;
    avatar: string | null;
    description: DescriptionSegment[];
  };
  /** The first VISIBLE_LABEL_COUNT definitions, i.e. what renders on load. */
  labels: LabelDefinition[];
  /** Total number of definitions, so the card knows whether to offer "Show All". */
  labelCount: number;
}

type LabelValueDefinitions =
  AppBskyLabelerDefs.LabelerViewDetailed["policies"]["labelValueDefinitions"];

function createClient() {
  return new XRPC({
    handler: simpleFetchHandler({ service: "https://public.api.bsky.app" }),
  });
}

/**
 * Flattens to the fields the UI renders. Labelers ship one locale per
 * translation and the page only ever reads the first.
 */
function toLabelDefinitions(
  definitions: LabelValueDefinitions
): LabelDefinition[] {
  return (definitions ?? []).map((definition) => {
    const locale = definition.locales[0];

    return {
      identifier: definition.identifier,
      name: locale?.name ?? definition.identifier,
      description: locale?.description ?? "",
    };
  });
}

/** Every label definition for a single labeler, used by the "Show All" route. */
export async function getLabelerLabels(
  did: At.DID
): Promise<LabelDefinition[]> {
  const { data } = await createClient().get("app.bsky.labeler.getServices", {
    params: { dids: [did], detailed: true },
  });

  const [view] = data.views as AppBskyLabelerDefs.LabelerViewDetailed[];

  return view ? toLabelDefinitions(view.policies.labelValueDefinitions) : [];
}

export async function getLabelers(): Promise<Labeler[]> {
  const resp = await fetch(
    "https://blue.mackuba.eu/xrpc/blue.feeds.mod.getLabellers"
  );
  const json = await resp.json();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const dids: At.DID[] = json.labellers.map((labeler: any) => labeler.did);
  const rpc = createClient();

  const labelers = (
    await Promise.all(
      chunked(dids, 10).map(async (chunk) => {
        const { data } = await rpc.get("app.bsky.labeler.getServices", {
          params: {
            dids: chunk,
            detailed: true,
          },
        });

        return data.views as AppBskyLabelerDefs.LabelerViewDetailed[];
      })
    )
  ).flat();

  const trimmed = await Promise.all(
    labelers.map(async (labeler): Promise<Labeler> => {
      const rt = new RichText({
        text: labeler.creator.description || "",
      });

      await rt.detectFacets(agent);

      const description: DescriptionSegment[] = [];

      for (const segment of rt.segments()) {
        if (segment.isLink() && segment.link) {
          description.push({
            type: "link",
            uri: segment.link.uri,
            text: segment.text,
          });
        } else if (segment.isMention() && segment.mention) {
          description.push({
            type: "mention",
            did: segment.mention.did,
            text: segment.text,
          });
        } else {
          description.push({ type: "text", text: segment.text });
        }
      }

      const labels = toLabelDefinitions(
        labeler.policies.labelValueDefinitions
      );

      // Only the fields the page renders are kept, and only the labels it
      // shows on load. See VISIBLE_LABEL_COUNT.
      return {
        uri: labeler.uri,
        likeCount: labeler.likeCount ?? 0,
        creator: {
          did: labeler.creator.did,
          handle: labeler.creator.handle,
          displayName: labeler.creator.displayName ?? null,
          avatar: labeler.creator.avatar ?? null,
          description,
        },
        labels: labels.slice(0, VISIBLE_LABEL_COUNT),
        labelCount: labels.length,
      };
    })
  );

  return trimmed.sort((a, b) => b.likeCount - a.likeCount);
}
