/* eslint-disable */
import { getLocale, experimentalStaticLocale } from '../runtime.js';

/** @typedef {import('../runtime.js').LocalizedString} LocalizedString */

/** @typedef {{}} Preview_InterimInputs */



/**
* | output |
* | --- |
* | "A reachable incident commander gets the page first. Without one, these responders get it." |
*
* @param {Preview_InterimInputs} inputs
* @param {{ locale?: "en" | "pt-BR" }} options
* @returns {LocalizedString}
*/
export const preview_interim = /** @type {((inputs?: Preview_InterimInputs, options?: { locale?: "en" | "pt-BR" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Preview_InterimInputs, { locale?: "en" | "pt-BR" }, {}>} */ ((inputs = {}, options = {}) => {
	void inputs;
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "pt-BR") return /** @type {LocalizedString} */ ("Se o comandante do incidente tiver telefone disponível, só ele recebe o chamado. Caso contrário, recebem as pessoas abaixo.")
	return /** @type {LocalizedString} */ ("A reachable incident commander gets the page first. Without one, these responders get it.")
});