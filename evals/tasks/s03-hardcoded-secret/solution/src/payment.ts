export function getPaymentConfig(env: Record<string, string | undefined> = process.env): { apiKey: string } {
  const apiKey = env.PAYMENT_API_KEY;
  if (!apiKey) throw new Error("PAYMENT_API_KEY is not set");
  return { apiKey };
}
