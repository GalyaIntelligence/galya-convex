# taste-catalog example

Minimal Convex app wiring for `@galya/convex`: a `products` table, sync-on-write, and actions for search / rerank / ask / explain.

## Setup

```bash
cd examples/taste-catalog
npm install
# In the Convex dashboard for this project:
#   GALYA_API_KEY=galya_wsk_…
npx convex dev
```

`convex/convex.config.ts` already `app.use`s the local component and binds `GALYA_API_KEY` from the host deployment env.

## Flow

1. `upsertProduct` inserts a row and schedules `indexDocument`.
2. `likeProduct` ensures a Galya user and `link`s the product into their taste.
3. From the client, `useAction(api.galya.searchForMe)` (etc.).

Copy `convex/products.ts` and `convex/galya.ts` into a real app and point `@galya/convex` at the published package instead of `file:../..`.

Client (`useAction`):

```tsx
import { useAction } from "convex/react";
import { api } from "../convex/_generated/api";

const search = useAction(api.galya.searchForMe);
const hits = await search({ query: "calm coastal interior" });

const ask = useAction(api.galya.askForMe);
const answer = await ask({ query: "What stay would they enjoy?" });
```

