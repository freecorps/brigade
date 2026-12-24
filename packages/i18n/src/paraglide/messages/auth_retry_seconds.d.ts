export type LocalizedString = import('../runtime.js').LocalizedString;
export type Auth_Retry_SecondsInputs = {
    seconds: NonNullable<unknown>;
};
/** @typedef {import('../runtime.js').LocalizedString} LocalizedString */
/** @typedef {{ seconds: NonNullable<unknown> }} Auth_Retry_SecondsInputs */
/**
* | output |
* | --- |
* | "Try signing in again in {seconds} s." |
*
* @param {Auth_Retry_SecondsInputs} inputs
* @param {{ locale?: "en" | "pt-BR" }} options
* @returns {LocalizedString}
*/
export declare const auth_retry_seconds: ((inputs: Auth_Retry_SecondsInputs, options?: {
    locale?: "en" | "pt-BR";
}) => LocalizedString) & import('../runtime.js').MessageMetadata<Auth_Retry_SecondsInputs, {
    locale?: "en" | "pt-BR";
}, {}>;
