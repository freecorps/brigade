/* eslint-disable */
import { getLocale, experimentalStaticLocale } from '../runtime.js';

/** @typedef {import('../runtime.js').LocalizedString} LocalizedString */

/** @typedef {{}} Preview_OnceInputs */



/**
* | output |
* | --- |
* | "Below the threshold, only the first reachable level gets a page." |
*
* @param {Preview_OnceInputs} inputs
* @param {{ locale?: "en" | "pt-BR" }} options
* @returns {LocalizedString}
*/
export const preview_once = /** @type {((inputs?: Preview_OnceInputs, options?: { locale?: "en" | "pt-BR" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Preview_OnceInputs, { locale?: "en" | "pt-BR" }, {}>} */ ((inputs = {}, options = {}) => {
	void inputs;
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "pt-BR") return /** @type {LocalizedString} */ ("Abaixo do limite, só o primeiro nível disponível recebe o chamado.")
	return /** @type {LocalizedString} */ ("Below the threshold, only the first reachable level gets a page.")
});