// NEGATIVE FIXTURE: app source reading the retired photo upload key's build name — founder-keys-absent MUST fail on it.
export const uploadKey = process.env.EXPO_PUBLIC_MEDIA_WRITE_KEY ?? '';
