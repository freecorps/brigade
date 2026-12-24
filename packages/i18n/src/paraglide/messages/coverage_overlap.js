/* eslint-disable */
import { getLocale, experimentalStaticLocale } from '../runtime.js';

/** @typedef {import('../runtime.js').LocalizedString} LocalizedString */

/** @typedef {{}} Coverage_OverlapInputs */



/**
* | output |
* | --- |
* | "During an overlap, the most recently added override wins." |
*
* @param {Coverage_OverlapInputs} inputs
* @param {{ locale?: "en" | "pt-BR" }} options
* @returns {LocalizedString}
*/
export const coverage_overlap = /** @type {((inputs?: Coverage_OverlapInputs, options?: { locale?: "en" | "pt-BR" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Coverage_OverlapInputs, { locale?: "en" | "pt-BR" }, {}>} */ ((inputs = {}, options = {}) => {
	void inputs;
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "pt-BR") return /** @type {LocalizedString} */ ("Em caso de sobreposição, vale a última substituição adicionada.")
	return /** @type {LocalizedString} */ ("During an overlap, the most recently added override wins.")
});