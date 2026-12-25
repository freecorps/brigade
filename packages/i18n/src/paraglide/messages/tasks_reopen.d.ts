export type LocalizedString = import('../runtime.js').LocalizedString;
export type Tasks_ReopenInputs = {};
/** @typedef {import('../runtime.js').LocalizedString} LocalizedString */
/** @typedef {{}} Tasks_ReopenInputs */
/**
* | output |
* | --- |
* | "Reopen" |
*
* @param {Tasks_ReopenInputs} inputs
* @param {{ locale?: "en" | "pt-BR" }} options
* @returns {LocalizedString}
*/
export declare const tasks_reopen: ((inputs?: Tasks_ReopenInputs, options?: {
    locale?: "en" | "pt-BR";
}) => LocalizedString) & import('../runtime.js').MessageMetadata<Tasks_ReopenInputs, {
    locale?: "en" | "pt-BR";
}, {}>;
