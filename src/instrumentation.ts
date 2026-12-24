export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { assertProductionRuntime } = await import("@/server/env");
  try {
    assertProductionRuntime();
  } catch (error) {
    const message = error instanceof Error ? error.message : "Production configuration is incomplete.";
    console.error(message);
    process.exit(1);
  }
}
