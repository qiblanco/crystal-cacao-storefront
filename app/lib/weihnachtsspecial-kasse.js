import {useLoaderData, useRouteLoaderData} from 'react-router';

/**
 * Kassenbetrag EINER Awake-Tuete im Markt des Besuchers, aus den
 * root-Loaderdaten (ladeWeihnachtsKasse in lib/weihnachtsspecial.js; Elina
 * EL-20261220-10ceeacf, Weihnachtsspecial auch international). Eigene Datei,
 * weil weihnachtsspecial.js frameworkfrei bleibt (wie markt-land.js neben
 * markt-pricing.js).
 *
 * ZWEI QUELLEN: hier liefert den Wert der root-Loader. Im Spiegel auf
 * qiblanco.com läuft diese Datei unter dessen root.jsx, die ihn nicht kennt;
 * dort legen ihn die Hüllen der Spiegel-Seiten in ihre eigenen Loaderdaten
 * (qiblanco app/crystal-spiegel-rahmen/wirt-daten.js), damit keine andere
 * Seite des Ladens dafür rechnet. `spiegel-nachzug vergleiche` prüft, dass
 * eine der beiden Quellen das Feld dort trägt.
 *
 * FAIL-CLOSED: fehlt der Wert (EUR-Markt, Ende der Laufzeit, Fehler), ist er
 * null, und im Ausland bleibt der Stand vorher.
 *
 * @returns {{waehrung: string, land: string, zeileNetto: number}|null}
 */
export function useWeihnachtsKasse() {
  const root = useRouteLoaderData('root');
  const route = useLoaderData();
  return root?.weihnachtsKasse || route?.weihnachtsKasse || null;
}
