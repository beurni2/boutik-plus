import { Text, View } from 'react-native';
import { R, TY, ty } from '../ui/r2/tokens';
import { reference } from './view';

const REF = ty(TY.bodyStrong, R.ink);
const LONG = ty(TY.meta, R.muted);

/**
 * SUIVI-VRAI-1 — one order, one name in every room of the console: « Réf.
 * A7F877 », the words the buyer reads on her phone, whole and first, with the
 * long number small under it for when it must be read out. `coupe`: a row that
 * opens a page holding that number whole keeps it to one line.
 */
export function NomCommande({ orderId, coupe = false }: { orderId: string; coupe?: boolean }) {
  return (
    <View>
      <Text style={REF}>{reference(orderId)}</Text>
      <Text style={LONG} {...(coupe ? { numberOfLines: 1 } : {})}>{orderId}</Text>
    </View>
  );
}
