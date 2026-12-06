/**
 * Point d'entrée du background Firefox MV3 (`background.scripts`, event page
 * non persistante), T011.
 *
 * Les deux déclencheurs explicites sont enregistrés SYNCHRONEMENT au niveau
 * supérieur du script, pour que Firefox les retrouve au réveil de l'event
 * page. Ils appellent tous deux l'unique fonction métier `captureAndClose`.
 *
 * Aucun autre listener : ni `tabs.onRemoved`, ni `tabs.onUpdated`, ni
 * `webNavigation` — une fermeture ordinaire d'onglet ne réveille rien (T061).
 */

import { getBrowserApi } from './browser-api.js';
import { registerListeners } from './listeners.js';

registerListeners(getBrowserApi());
