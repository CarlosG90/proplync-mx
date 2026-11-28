/**
 * PropLync Mini · "Tu página al X%": what is left to make the page look complete
 * -----------------------------------------------------------------------------
 * WHY THIS EXISTS
 * A new page starts with a name, a WhatsApp and some services; the rest (logo, cover, a photo, a few words about
 * you) is in the panel's cards and easy to miss. This lists what is missing, in order of how much it changes the
 * page, so the panel can show one progress bar and one button per item.
 *
 * A classic script (like business-types.js): the panel loads it with <script src>, the tests import it for the
 * side effect. Pure: state in, items out.
 * -----------------------------------------------------------------------------
 */
(function (root) {
  'use strict';
  /** state: { agency, services, listings, assets, hasListings } → [{ key, done, es, en, hint: [es, en], target }] */
  function items(state) {
    var a = state.agency || {}, svcs = state.services || [], props = state.listings || [];
    var content = state.hasListings && !svcs.length ? props.length : svcs.length;
    var visual = svcs.some(function (x) { return x.price != null || x.image || (x.images && x.images.length); }) ||
      props.some(function (p) { return p.image || (p.images && p.images.length); });
    return [
      { key: 'logo', done: !!a.logo_url, es: 'Sube tu logo o una foto', en: 'Upload your logo or a photo', target: 'c-logo-prev',
        hint: ['Es lo primero que ve tu cliente.', 'It is the first thing your client sees.'] },
      { key: 'cover', done: !!a.cover_url, es: 'Agrega una foto de portada', en: 'Add a cover photo', target: 'c-cover-prev',
        hint: ['Puede ser tu local, tu trabajo o un folleto.', 'Your shop, your work or a flyer.'] },
      { key: 'bio', done: String(a.bio || '').trim().length >= 20, es: 'Cuéntales quién eres', en: 'Tell them who you are', target: 'c-bio',
        hint: ['Una o dos frases bastan.', 'One or two sentences are enough.'] },
      { key: 'content', done: content >= 3, es: state.hasListings && !svcs.length ? 'Agrega al menos 3 propiedades' : 'Agrega al menos 3 servicios',
        en: state.hasListings && !svcs.length ? 'Add at least 3 properties' : 'Add at least 3 services', target: state.hasListings && !svcs.length ? 'pn-props-card' : 'pn-svc-card',
        hint: ['Tu página se ve mejor con varios.', 'Your page looks better with several.'] },
      { key: 'visual', done: visual, es: 'Pon precio o foto a un servicio', en: 'Add a price or photo to a service', target: 'pn-svc-card',
        hint: ['Tus clientes deciden más rápido.', 'Your clients decide faster.'] },
      { key: 'reach', done: !!(a.public_email || a.instagram || a.facebook || a.tiktok || a.website), es: 'Agrega tu correo o tus redes', en: 'Add your email or social links', target: 'c-email',
        hint: ['Más formas de contactarte.', 'More ways to reach you.'] }
    ];
  }
  function percent(list) {
    var done = list.filter(function (i) { return i.done; }).length;
    return list.length ? Math.round(100 * done / list.length) : 0;
  }
  root.MINI_SETUP = { items: items, percent: percent };
})(typeof window !== 'undefined' ? window : globalThis);
