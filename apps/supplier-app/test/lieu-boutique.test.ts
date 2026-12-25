import { afterEach, describe, expect, it } from 'vitest';
import { lirePoint } from '../src/commandes/lieu-boutique';
import { telephonePourCourse } from '../src/commandes/telephone';
import { resolveOperationsService } from '../src/operations/service';
import { wire, wiredEnv } from './rendu';

/**
 * LIEU-BOUTIQUE-1 — the readings behind the shop's place: the map point the
 * founder pastes, the number that leaves with the course, and the place as the
 * book gives it back.
 *
 * The pasted texts are the forms his phone gives: the two numbers Google Maps
 * copies, the degrees Apple's Plans copies (an iPhone in English, then in
 * French), and the long links each of them, and a WhatsApp position, open.
 *
 * A link says where the shop is, or only what is in the middle of a screen:
 * the second is a wrong place two kilometres away that looks like a right one.
 */

const OUAGA = { lat: 12.3714, lng: -1.5197 };

describe('the map point he pastes', () => {
  it.each([
    ['the two numbers', '12.3714, -1.5197'],
    ['the two numbers in brackets', '(12.3714, -1.5197)'],
    ['the two numbers apart by a space only', ' 12.3714 -1.5197 '],
    ['Plans, an iPhone in English', '12.3714° N, 1.5197° W'],
    ['Plans, an iPhone in French', '12,3714° N, 1,5197° O'],
    ['a WhatsApp position', 'https://maps.google.com/maps?q=12.3714%2C-1.5197&z=17&hl=fr'],
    ['a Google search link', 'https://www.google.com/maps/search/?api=1&query=12.3714,-1.5197'],
    ['a Google link written loc:', 'https://maps.google.com/?q=loc:12.3714,-1.5197'],
    ['a Plans link', 'https://maps.apple.com/?ll=12.3714,-1.5197&q=Boutique&t=m'],
    ['a newer Plans link', 'https://maps.apple.com/place?coordinate=12.3714,-1.5197&name=Boutique'],
    ['a pin he dropped, its Google link once opened', 'https://www.google.com/maps/search/12.371400,+-1.519700?entry=tts'],
    ['the same link, its space written %20', 'https://www.google.com/maps/search/12.371400,%20-1.519700?entry=tts'],
    ['a Google page named by its numbers', 'https://www.google.com/maps/place/12.3714,-1.5197/@12.3999,-1.4999,14z'],
    ['a search link with a space between the numbers', 'https://www.google.com/maps/search/?api=1&query=12.3714%2C%20-1.5197'],
    ['a marker beside the middle of the screen', 'https://maps.google.com/maps?ll=12.3999,-1.4999&z=14&q=12.3714,-1.5197'],
    ['a WhatsApp position in an exported chat', 'localisation : https://maps.google.com/?q=12.371400,-1.519700'],
    ['the way to a shop', 'https://www.google.com/maps/dir/?api=1&origin=12.3999,-1.4999&destination=12.3714,-1.5197'],
    ['the way to a shop, an older link', 'https://maps.google.com/maps?saddr=12.3999,-1.4999&daddr=12.3714,-1.5197'],
    ['the two numbers between the marks an iPhone copies with them', '\u202d12.3714, -1.5197\u202c'],
  ])('%s', (_quoi, texte) => {
    expect(lirePoint(texte)).toEqual(OUAGA);
  });

  it('degrees, minutes and seconds', () => {
    const lu = lirePoint(`12°22'17.0"N 1°31'10.9"W`);
    expect(lu).toEqual({ lat: expect.closeTo(12.371389, 5), lng: expect.closeTo(-1.519694, 5) });
  });

  it('a shop in the east of the country, where the second number is above zero', () => {
    for (const texte of ['12.0628° N, 0.3508° E', '12.0628, 0.3508']) expect(lirePoint(texte), texte).toEqual({ lat: 12.0628, lng: 0.3508 });
  });

  it('keeps six decimals: a hand\'s width', () => {
    expect(lirePoint('12.37141234567, -1.51979876543')).toEqual({ lat: 12.371412, lng: -1.519799 });
  });

  it('a shop\'s own Google page names the shop\'s point, never the middle of the screen beside it', () => {
    expect(lirePoint('https://www.google.com/maps/place/Boutique/@12.3999,-1.4999,17z/data=!3m1!4b1!4m6!3m5!1s0x0:0x0!8m2!3d12.3714!4d-1.5197!16s'))
      .toEqual(OUAGA);
  });

  it.each([
    ['a short Google link', 'https://maps.app.goo.gl/AbCdEf123', 'lien'],
    ['a sentence', 'à côté de la pharmacie', 'illisible'],
    ['one number', '12.3714', 'illisible'],
    ['a phone number', '70 12 34 56', 'illisible'],
    ['a Google page with a name only', 'https://www.google.com/maps/search/?api=1&query=pharmacie', 'lien'],
    ['a shop\'s name with its short link, as Android shares it', 'Boutique Test\nGounghin, Ouagadougou\nhttps://maps.app.goo.gl/AbCdEf123', 'lien'],
    ['the middle of a Google page', 'https://www.google.com/maps/@12.3714,-1.5197,17z?hl=fr', 'lien'],
    ['the whole country on the screen', 'https://www.google.com/maps/@12.2380,-1.5616,7z?hl=fr', 'lien'],
    ['a page of search results', 'https://www.google.com/maps/search/pharmacie/@12.3655,-1.5412,14z/data=!3m1!4b1?hl=fr', 'lien'],
    ['a shop\'s page whose link was cut before its point', 'https://www.google.com/maps/place/Boutique+Test/@12.3655,-1.5412,14z', 'lien'],
    ['the way to a shop, on the screen', 'https://www.google.com/maps/dir/12.3500,-1.5600/Boutique+Test/@12.3607,-1.5399,14z/data=!3m1!4b1!4m9!4m8!1m1!4e1!1m5!1m1!1s0x0:0x0!2m2!1d-1.5197!2d12.3714', 'lien'],
    ['a map enlarged from a web page', 'https://maps.google.com/maps?ll=12.3655,-1.5412&z=14&t=m&hl=fr&mapclient=embed&cid=1234567890', 'lien'],
    ['the middle of a Plans screen', 'https://maps.apple.com/?ll=12.3655,-1.5412&z=14&t=m', 'lien'],
    ['a Plans search', 'https://maps.apple.com/search?query=pharmacie&center=12.3655,-1.5412&span=0.05,0.05', 'lien'],
    ['a street number', 'https://www.google.com/maps?q=12,1 avenue Kwame Nkrumah', 'lien'],
    ['the two numbers the wrong way round', '-1.5197, 12.3714', 'hors_pays'],
    ['Paris', '48.8566, 2.3522', 'hors_pays'],
    ['the same numbers south of the equator', '12.3714° S, 1.5197° W', 'hors_pays'],
    ['the zero point', '0.0, 0.0', 'hors_pays'],
    ['Bamako, too far west', '12.6392, -8.0029', 'hors_pays'],
    ['Dosso, too far east', '13.0490, 3.1937', 'hors_pays'],
  ])('%s is refused by its name', (_quoi, texte, raison) => {
    expect(lirePoint(texte)).toBe(raison);
  });

  it('the four ends of the country are inside', () => {
    for (const p of ['15.05, -0.3', '9.45, -3.2', '13.7, -5.5', '12.0, 2.35']) expect(lirePoint(p), p).toEqual(expect.any(Object));
  });
});

describe('the number that leaves with the course', () => {
  it.each([
    ['70123456', '70 12 34 56'],
    ['70 12 34 56', '70 12 34 56'],
    ['+226 70123456', '+226 70 12 34 56'],
    ['22670123456', '+226 70 12 34 56'],
    // A foreign number keeps its digits together: its pairs are not ours to guess.
    ['+33 6 12 34 56 78', '+33612345678'],
    // Copied from a contact, a number comes between marks nobody sees.
    ['\u202a+226 70 12 34 56\u202c', '+226 70 12 34 56'],
    ['\u200e70 12 34 56', '70 12 34 56'],
    // Séra refuses a whole course for a number it cannot dial: none is sent.
    ['', ''],
    ['chez Awa', ''],
    ['70 12 34 56 / 76 00 00 00', ''],
  ])('« %s » leaves as « %s »', (brut, attendu) => {
    expect(telephonePourCourse(brut)).toBe(attendu);
  });
});

describe('the place as the book gives it back', () => {
  const LIEU = { zone: 'Gounghin', landmark: 'portail bleu', directions: '', maskedRelay: '' };
  afterEach(() => { delete (globalThis as { fetch?: unknown }).fetch; });

  async function carteLue(lieu: unknown) {
    wiredEnv();
    wire([(p) => (p === '/fulfillment/supplier-contacts'
      ? { status: 200, json: { ok: true, contacts: [{ supplierId: 'F-0001', name: 'Boutique Test Un', phone: '70000001', lieu }] } }
      : null)]);
    const r = await resolveOperationsService()!.listSupplierContacts('cle-ops');
    expect(r.ok).toBe(true);
    return r.ok ? r.contacts : [];
  }

  it('a whole place is read, with its point or without', async () => {
    expect((await carteLue(LIEU))[0]!.lieu).toEqual(LIEU);
    expect((await carteLue({ ...LIEU, pin: OUAGA }))[0]!.lieu).toEqual({ ...LIEU, pin: OUAGA });
  });

  it.each([
    ['no place', undefined],
    ['null', null],
    ['no quartier', { ...LIEU, zone: '' }],
    ['no landmark', { ...LIEU, landmark: '' }],
    ['no directions', { ...LIEU, directions: undefined }],
    ['half a point', { ...LIEU, pin: { lat: 12.3714 } }],
    ['a point in words', { ...LIEU, pin: { lat: '12.3714', lng: '-1.5197' } }],
    ['a point that is null', { ...LIEU, pin: null }],
  ])('%s: no place at all, and the card is still his', async (_quoi, lieu) => {
    expect(await carteLue(lieu)).toEqual([{ supplierId: 'F-0001', name: 'Boutique Test Un', phone: '70000001' }]);
  });
});
