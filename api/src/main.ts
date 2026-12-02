import { createApp } from "./app";
import { readConfig } from "./config";

void createApp()
  .then((app) => app.listen(readConfig().PORT, "0.0.0.0"))
  .catch((error) => {
    console.error(
      JSON.stringify({
        event: "startup.failed",
        errorType: error instanceof Error ? error.name : "Unknown",
        message: "Check configuration and database connectivity",
      }),
    );
    process.exitCode = 1;
  });
