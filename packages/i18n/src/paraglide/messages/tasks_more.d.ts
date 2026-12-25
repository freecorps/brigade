export type LocalizedString = import('../runtime.js').LocalizedString;
export type Tasks_MoreInputs = {};
/** @typedef {import('../runtime.js').LocalizedString} LocalizedString */
/** @typedef {{}} Tasks_MoreInputs */
/**
* | output |
* | --- |
* | "Show more tasks" |
*
* @param {Tasks_MoreInputs} inputs
* @param {{ locale?: "en" | "pt-BR" }} options
* @returns {LocalizedString}
*/
export declare const tasks_more: ((inputs?: Tasks_MoreInputs, options?: {
    locale?: "en" | "pt-BR";
}) => LocalizedString) & import('../runtime.js').MessageMetadata<Tasks_MoreInputs, {
    locale?: "en" | "pt-BR";
}, {}>;
