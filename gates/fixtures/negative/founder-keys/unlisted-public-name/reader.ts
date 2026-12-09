// NEGATIVE FIXTURE: app source reading a public build name that is not on the allowed list — founder-keys-absent MUST fail on it.
export const extra = process.env.EXPO_PUBLIC_OPS_KEY ?? '';
