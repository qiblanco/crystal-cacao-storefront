import {useEffect} from 'react';
import {useLocation} from 'react-router';
import {
  AnalyticsEventName,
  getClientBrowserParameters,
  sendShopifyAnalytics,
  useAnalytics,
} from '@shopify/hydrogen';
import {regionPolitik} from '~/lib/shopify-tracking-tor';

/**
 * Reicht Shopify den Seitenaufruf der Einstiegsseite nach, wenn der Besucher schon weitergeklickt
 * hat, bevor Shopifys Analytik bereit war (sie startet erst nach der Hydration, root.jsx).
 *
 * Hydrogen liest Adresse und Titel erst beim Senden aus dem Fenster und behält bis dahin nur das
 * letzte page_viewed; ein zusätzliches `publish` für den Einstieg hilft deshalb nicht. Diese
 * Komponente hört auf die erste wirklich zugestellte Seitenansicht. Steht der Besucher da noch auf
 * dem Einstieg, meldet Hydrogen ihn selbst. Sonst geht er hier genau einmal davor hinaus.
 *
 * Einwilligung: zugestellt wird nur, wenn das Tor (lib/shopify-tracking-tor.js) offen ist. Zusätzlich
 * muss die Statistik schon beim Verlassen des Einstiegs erlaubt gewesen sein: eine Seite, die vor
 * der Wahl gesehen wurde, wird nicht nachträglich gemeldet.
 *
 * Probe: homepage-bauer/pruefungen/probe_einstieg_seitenaufruf.py (shared-state); FEHLER-DB F-3096.
 */

// Am Modul statt in der Komponente: gilt je geladenem Dokument, auch nach einem Neuaufbau.
let einstieg = null;
let seite = null;
let erledigt = false;

function statistikErlaubt() {
  const cb = window.Cookiebot;
  if (cb?.hasResponse && cb.consent) return cb.consent.statistics === true;
  return regionPolitik(document) === 'optout';
}

function einstiegNachreichen(ansicht) {
  const {shop} = ansicht;
  const privat = window.Shopify?.customerPrivacy;
  // Dieselbe Bedingung wie in Hydrogens pageViewHandler: ohne sie sendet auch er nichts.
  if (erledigt || !einstieg || !shop?.shopId || !privat?.analyticsProcessingAllowed()) return;
  erledigt = true;
  const reactWeiter = seite !== einstieg.seite;
  const fensterWeiter = window.location.pathname !== einstieg.fenster.path;
  if (!reactWeiter && !fensterWeiter) return;
  if (!(einstieg.erlaubt ?? statistikErlaubt())) return;
  const marketing = privat.marketingAllowed();
  const verkauf = privat.saleOfDataAllowed();
  sendShopifyAnalytics({
    eventName: AnalyticsEventName.PAGE_VIEW_2,
    payload: {
      shopifySalesChannel: 'hydrogen',
      ...shop,
      ...getClientBrowserParameters(),
      ...einstieg.fenster,
      hasUserConsent: true,
      analyticsAllowed: true,
      marketingAllowed: marketing,
      saleOfDataAllowed: verkauf,
      ccpaEnforced: !verkauf,
      gdprEnforced: !marketing,
    },
  })?.catch(() => {});
  // Hydrogen sendet die zweite Seite unmittelbar danach und stempelt mit Date.now(). Höchstens 1 ms
  // warten, sonst tragen beide dieselbe Zeit. Als Feld, weil der Bau eine lokale Variable samt
  // Schleife als wirkungslos entfernt.
  einstieg.gesendet = Date.now();
  while (Date.now() === einstieg.gesendet);
  // Der Router wechselt die Adresse kurz vor React. Diese Ansicht ist dann noch die des Einstiegs,
  // Hydrogen gäbe ihr aber die neue Adresse und meldete die zweite Seite gleich darauf noch einmal.
  // Ohne `shop` verwirft Hydrogen sie (eine Zeile in der Konsole). Der Meta-Pixel liest
  // an diesem Ereignis nur `url`.
  if (!reactWeiter) ansicht.shop = null;
}

export function EinstiegSeitenaufruf() {
  const {subscribe} = useAnalytics();
  const {pathname, search} = useLocation();

  useEffect(() => {
    seite = pathname + search;
    if (!einstieg) {
      const {href, pathname: path, search: suche} = window.location;
      einstieg = {
        seite,
        fenster: {url: href, path, search: suche, title: document.title, referrer: document.referrer},
      };
    } else if (seite !== einstieg.seite) {
      einstieg.erlaubt ??= statistikErlaubt();
    }
  }, [pathname, search]);

  useEffect(() => {
    subscribe('page_viewed', einstiegNachreichen);
  }, [subscribe]);

  return null;
}
