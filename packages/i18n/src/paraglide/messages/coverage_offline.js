/* eslint-disable */
import { getLocale, experimentalStaticLocale } from '../runtime.js';

/** @typedef {import('../runtime.js').LocalizedString} LocalizedString */

/** @typedef {{}} Coverage_OfflineInputs */



/**
* | output |
* | --- |
* | "Reconnect to schedule coverage. Nothing was sent." |
*
* @param {Coverage_OfflineInputs} inputs
* @param {{ locale?: "en" | "pt-BR" }} options
* @returns {LocalizedString}
*/
export const coverage_offline = /** @type {((inputs?: Coverage_OfflineInputs, options?: { locale?: "en" | "pt-BR" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Coverage_OfflineInputs, { locale?: "en" | "pt-BR" }, {}>} */ ((inputs = {}, options = {}) => {
	void inputs;
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "pt-BR") return /** @type {LocalizedString} */ ("Reconecte para agendar a cobertura. Nada foi enviado.")
	return /** @type {LocalizedString} */ ("Reconnect to schedule coverage. Nothing was sent.")
});