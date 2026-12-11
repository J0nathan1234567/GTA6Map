import serverless from "serverless-http";
import app from "../../index.js";

// The existing Express routes remain the single source of truth. Netlify
// invokes them on demand and the /api/* rewrite preserves the public API URLs.
export const handler = serverless(app);
