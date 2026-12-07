import { describe, expect, it } from 'vitest';
import { attestedTier, parseAttestedSuppliers } from '../src/attested-suppliers.js';

/**
 * ═══ THE LIST OF SUPPLIERS THE FOUNDER CHECKED, READ THE SAME WHATEVER ITS SEPARATOR ═══
 *
 * He types the list in a settings box: one number per line, or numbers with
 * commas between them. Both read the same, and the spaces at either end of a
 * number are dropped. A space INSIDE a piece is never a separator: such a
 * piece, or one that is not a supplier number at all, matches nobody — the
 * list fails closed for it, and never splits it into numbers he did not type.
 */

const liste = (raw: string) => ({ VERIFIED_SUPPLIERS: raw });

describe('the checked-suppliers list', () => {
  it('one per line, or commas between them, read the same; spaces at either end are dropped; blanks are dropped', () => {
    expect(parseAttestedSuppliers('F-0001\nF-0002\n')).toEqual(['F-0001', 'F-0002']);
    expect(parseAttestedSuppliers('F-0001,F-0002')).toEqual(['F-0001', 'F-0002']);
    expect(parseAttestedSuppliers(' F-0001 , F-0002 ,, ')).toEqual(['F-0001', 'F-0002']);
    expect(parseAttestedSuppliers('F-0001\r\n F-0002\r\n\r\n')).toEqual(['F-0001', 'F-0002']);
    expect(parseAttestedSuppliers('F-0001,\nF-0002')).toEqual(['F-0001', 'F-0002']);
    expect(parseAttestedSuppliers('F-0001\rF-0002'), 'a lone carriage return separates too').toEqual(['F-0001', 'F-0002']);
    expect(parseAttestedSuppliers(undefined)).toEqual([]);
    expect(parseAttestedSuppliers(' \n , ')).toEqual([]);
  });

  it('a piece with a space inside matches nobody — never split into two numbers', () => {
    expect(parseAttestedSuppliers('F-0001 F-0002')).toEqual([]);
    expect(parseAttestedSuppliers('F-0003\nF-0001 F-0002')).toEqual(['F-0003']);
    for (const id of ['F-0001', 'F-0002']) expect(attestedTier(id, liste('F-0001 F-0002')), id).toBe('provisional');
    expect(attestedTier('F-0003', liste('F-0003\nF-0001 F-0002'))).toBe('verified');
    expect(parseAttestedSuppliers('F-0001;F-0002,F-0003 x'), 'a semicolon is not a separator either').toEqual([]);
  });

  it('a piece that is not a supplier number matches nobody, and the others still do', () => {
    expect(parseAttestedSuppliers('F_0001,F-0002')).toEqual(['F-0002']);
    expect(parseAttestedSuppliers('É-1\nF-0002')).toEqual(['F-0002']);
    expect(attestedTier('F_0001', liste('F_0001,F-0002'))).toBe('provisional');
    expect(attestedTier('F-0002', liste('F_0001,F-0002'))).toBe('verified');
  });
});
