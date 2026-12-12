This is a [Next.js](https://nextjs.org) project bootstrapped with [`create-next-app`](https://nextjs.org/docs/app/api-reference/cli/create-next-app).

## Getting Started

First, run the development server:

```bash
npm run dev
# or
yarn dev
# or
pnpm dev
# or
bun dev
```

Open [http://localhost:3000](http://localhost:3000) with your browser to see the result.

You can start editing the page by modifying `app/page.tsx`. The page auto-updates as you edit the file.

This project uses [`next/font`](https://nextjs.org/docs/app/building-your-application/optimizing/fonts) to automatically optimize and load [Geist](https://vercel.com/font), a new font family for Vercel.

## Rehearse a case locally

Open the matching board, choose **Walk → Scenario → Load cases** and select a JSON
file. Each anchor is a command or read-model ID on that board. For example, the
following case works with `e2e/fixtures/model.json`.

```json
{
  "title": "Ordering",
  "anchors": ["c1"],
  "cases": [{
    "id": "order-1",
    "title": "Order accepted",
    "given": ["A full basket"],
    "when": ["The customer orders"],
    "then": ["The order appears in the order view"]
  }]
}
```

Use the facts to pick an event. The editor offers possible outcomes and one
policy step at a time. It does not evaluate the conditions. Use **Show all**
for a handoff outside the suggested paths. Direct queries can be checked against
the displayed node without playing events. Choose **Edit scenario** to compare
the expected result after playback. The selection lasts only for this walkthrough.

## Learn More

To learn more about Next.js, take a look at the following resources:

- [Next.js Documentation](https://nextjs.org/docs) - learn about Next.js features and API.
- [Learn Next.js](https://nextjs.org/learn) - an interactive Next.js tutorial.

You can check out [the Next.js GitHub repository](https://github.com/vercel/next.js) - your feedback and contributions are welcome!

## Deploy on Vercel

The easiest way to deploy your Next.js app is to use the [Vercel Platform](https://vercel.com/new?utm_medium=default-template&filter=next.js&utm_source=create-next-app&utm_campaign=create-next-app-readme) from the creators of Next.js.

Check out our [Next.js deployment documentation](https://nextjs.org/docs/app/building-your-application/deploying) for more details.
