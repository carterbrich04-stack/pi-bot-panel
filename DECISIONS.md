# Pi Bot Panel decisions

- **App and hosting.** We used Next.js on Vercel so the team could open the panel on a phone and deploy from GitHub. Revisit the free hosting setup before offering the panel as a paid product.
- **Data and limits.** We used Neon Postgres because the panel and the MCP server share the same account settings. A database check can refuse a trade whichever path recorded it. If the Pi starts sending trades, test that a pause and a daily limit work all the way from the panel to the Pi.
- **Access.** Both the website and the four MCP tools use the same role checks. The server looks up the person behind each key. Revisit the permission tests whenever a new role or tool is added.
- **Tests and monitoring.** Vitest runs the Postgres schema locally with PGlite. GitHub Actions runs the tests and checks the deployed health endpoint every 15 minutes. Revisit the alert interval if someone needs to know about an outage sooner.
