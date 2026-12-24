/* eslint-disable */
import { getLocale, experimentalStaticLocale } from '../runtime.js';

/** @typedef {import('../runtime.js').LocalizedString} LocalizedString */

/** @typedef {{}} Auth_Error_CredentialsInputs */



/**
* | output |
* | --- |
* | "Check your email and password or reset your password." |
*
* @param {Auth_Error_CredentialsInputs} inputs
* @param {{ locale?: "en" | "pt-BR" }} options
* @returns {LocalizedString}
*/
export const auth_error_credentials = /** @type {((inputs?: Auth_Error_CredentialsInputs, options?: { locale?: "en" | "pt-BR" }) => LocalizedString) & import('../runtime.js').MessageMetadata<Auth_Error_CredentialsInputs, { locale?: "en" | "pt-BR" }, {}>} */ ((inputs = {}, options = {}) => {
	void inputs;
	const locale = experimentalStaticLocale ?? options.locale ?? getLocale()
	if (locale === "pt-BR") return /** @type {LocalizedString} */ ("Confira seu e-mail e sua senha ou redefina a senha.")
	return /** @type {LocalizedString} */ ("Check your email and password or reset your password.")
});