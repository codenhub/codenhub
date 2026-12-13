window.REVIEW_DATA = {
  prTitle: "Refresh trip ETA after socket reconnect",
  branch: "main <- didier/ride-4262-reconnect-eta",
  checks: "Passed",
  risk: "Medium",
  groups: [
    {
      intent: "Prevent map camera reset when trip state refreshes",
      files: ["src/map/TripMap.tsx"],
      summary: "Preserves existing viewport bounds while updating driver marker coordinates."
    },
    {
      intent: "Resubscribe ETA stream cleanly after offline gap",
      files: ["src/sync/tripSync.ts", "src/sync/tripSync.test.ts"],
      summary: "Cancels stale quote timer before re-fetching latest server ETA."
    }
  ],
  diffPreview: [
    { file: "src/sync/tripSync.ts", added: 18, removed: 7, generated: false },
    { file: "src/sync/tripSync.test.ts", added: 42, removed: 0, generated: false },
    { file: "src/generated/schema.d.ts", added: 120, removed: 88, generated: true }
  ]
};
