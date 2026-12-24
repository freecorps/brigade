/* eslint-disable */
import { getLocale, experimentalStaticLocale } from '../runtime.js';

/** @typedef {import('../runtime.js').LocalizedString} LocalizedString */

/** @typedef {{}} Auth_Error_UnavailableInputs */



/**
* | output |
* | --- |
* | "Sign-in is temporarily unavailable. Try again in a few minutes." |
*
* @param {Auth_Error_UnavailableInputs} inputs
* @param {{ locale?: "en" | "pt-BR" }} options
* @returns {LocalizedString}
*/
export const auth_error_unavailable = /** @type {((inputs?: Auth_Error_UnavailableInputs, options?: { locale?: "en" | "pt-BR" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Auth_Error_UnavailableInputs, { locale?: "en" | "pt-BR" }, {}>} */ ((inputs = {}, options = {}) => {
	void inputs;
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "pt-BR") return /** @type {LocalizedString} */ ("O login está temporariamente indisponível. Tente de novo em alguns minutos.")
	return /** @type {LocalizedString} */ ("Sign-in is temporarily unavailable. Try again in a few minutes.")
});