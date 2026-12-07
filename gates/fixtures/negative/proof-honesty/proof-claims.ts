// NEGATIVE FIXTURE (B+I-09): a proof photo presented as proof of ownership,
// authenticity or current quantity — the proof-honesty gate MUST fail on this
// file. Never import this. Every line below MUST hit.

// copy strings — the photo made to promise what it cannot:
export const proofCopy = {
  authentique: 'La photo prouve que l’article est authentique', // proof→claim
  garantie: 'Produit garanti : voyez la photo de preuve', // claim→proof
  certifiee: 'Une image certifiée par le fournisseur', // proof→claim
  original: 'Vrai produit original, regardez la vidéo', // claim→proof
  proprietaire: 'Cette preuve montre que le vendeur est propriétaire', // proof→claim
  stock: 'Photo prise aujourd’hui : l’article est en stock réel', // proof→claim
  recevoir: 'Ce que vous allez recevoir : la même photo', // claim→proof
  meme: 'Cliché du même article que celui livré', // proof→claim
};

// field/identifier forms — a proof modelled as a proof of the claim:
export interface ProofClaims {
  proofOfOwnership: boolean; // proof-of-claim identifier
  preuveAuthenticite: string; // proof-of-claim identifier
  proof_stock: number; // proof-of-claim identifier
}
