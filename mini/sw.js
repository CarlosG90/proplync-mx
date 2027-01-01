/* WebListo · shows the notification of a new order (js/panel-orders.js turns it on, api/_push.js sends it).
   Nothing is cached: the pages always come from the network. */
self.addEventListener('push', function (e) {
  var d = {}; try { d = e.data.json(); } catch (x) {}
  e.waitUntil(self.registration.showNotification(d.title || 'WebListo', { body: d.body || '', tag: d.tag, icon: '/img/brand/weblisto-perfil-512.png', data: { url: d.url || '/panel' } }));
});
self.addEventListener('notificationclick', function (e) {
  e.notification.close();
  var url = new URL(e.notification.data.url, self.location.origin);
  if (url.origin !== self.location.origin) return;
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(function (list) {
    var open = list.filter(function (c) { return new URL(c.url).pathname === url.pathname; })[0];
    return open ? open.navigate(url.href).then(function (c) { return (c || open).focus(); }, function () { return open.focus(); }) : self.clients.openWindow(url.href);
  }));
});
