export type LocalizedString = import('../runtime.js').LocalizedString;
export type Preview_OnceInputs = {};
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
export declare const preview_once: ((inputs?: Preview_OnceInputs, options?: {
    locale?: "en" | "pt-BR";
}) => LocalizedString) & import('../runtime.js').MessageMetadata<Preview_OnceInputs, {
    locale?: "en" | "pt-BR";
}, {}>;
