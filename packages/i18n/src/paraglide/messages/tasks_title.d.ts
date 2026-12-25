export type LocalizedString = import('../runtime.js').LocalizedString;
export type Tasks_TitleInputs = {};
/** @typedef {import('../runtime.js').LocalizedString} LocalizedString */
/** @typedef {{}} Tasks_TitleInputs */
/**
* | output |
* | --- |
* | "My tasks" |
*
* @param {Tasks_TitleInputs} inputs
* @param {{ locale?: "en" | "pt-BR" }} options
* @returns {LocalizedString}
*/
export declare const tasks_title: ((inputs?: Tasks_TitleInputs, options?: {
    locale?: "en" | "pt-BR";
}) => LocalizedString) & import('../runtime.js').MessageMetadata<Tasks_TitleInputs, {
    locale?: "en" | "pt-BR";
}, {}>;
