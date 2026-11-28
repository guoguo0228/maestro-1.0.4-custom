#!/usr/bin/env node
"use strict";
var __create = Object.create;
var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __getProtoOf = Object.getPrototypeOf;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __commonJS = (cb, mod) => function __require() {
  try {
    return mod || (0, cb[__getOwnPropNames(cb)[0]])((mod = { exports: {} }).exports, mod), mod.exports;
  } catch (e) {
    throw mod = 0, e;
  }
};
var __copyProps = (to, from, except, desc) => {
  if (from && typeof from === "object" || typeof from === "function") {
    for (let key of __getOwnPropNames(from))
      if (!__hasOwnProp.call(to, key) && key !== except)
        __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
  }
  return to;
};
var __toESM = (mod, isNodeMode, target) => (target = mod != null ? __create(__getProtoOf(mod)) : {}, __copyProps(
  // If the importer is in node compatibility mode or this is not an ESM
  // file that has been converted to a CommonJS file using a Babel-
  // compatible transform (i.e. "__esModule" has not been set), then set
  // "default" to the CommonJS "module.exports" for node compatibility.
  isNodeMode || !mod || !mod.__esModule ? __defProp(target, "default", { value: mod, enumerable: true }) : target,
  mod
));

// node_modules/commander/lib/error.js
var require_error = __commonJS({
  "node_modules/commander/lib/error.js"(exports2) {
    var CommanderError2 = class extends Error {
      /**
       * Constructs the CommanderError class
       * @param {number} exitCode suggested exit code which could be used with process.exit
       * @param {string} code an id string representing the error
       * @param {string} message human-readable description of the error
       */
      constructor(exitCode, code, message) {
        super(message);
        Error.captureStackTrace(this, this.constructor);
        this.name = this.constructor.name;
        this.code = code;
        this.exitCode = exitCode;
        this.nestedError = void 0;
      }
    };
    var InvalidArgumentError2 = class extends CommanderError2 {
      /**
       * Constructs the InvalidArgumentError class
       * @param {string} [message] explanation of why argument is invalid
       */
      constructor(message) {
        super(1, "commander.invalidArgument", message);
        Error.captureStackTrace(this, this.constructor);
        this.name = this.constructor.name;
      }
    };
    exports2.CommanderError = CommanderError2;
    exports2.InvalidArgumentError = InvalidArgumentError2;
  }
});

// node_modules/commander/lib/argument.js
var require_argument = __commonJS({
  "node_modules/commander/lib/argument.js"(exports2) {
    var { InvalidArgumentError: InvalidArgumentError2 } = require_error();
    var Argument2 = class {
      /**
       * Initialize a new command argument with the given name and description.
       * The default is that the argument is required, and you can explicitly
       * indicate this with <> around the name. Put [] around the name for an optional argument.
       *
       * @param {string} name
       * @param {string} [description]
       */
      constructor(name, description) {
        this.description = description || "";
        this.variadic = false;
        this.parseArg = void 0;
        this.defaultValue = void 0;
        this.defaultValueDescription = void 0;
        this.argChoices = void 0;
        switch (name[0]) {
          case "<":
            this.required = true;
            this._name = name.slice(1, -1);
            break;
          case "[":
            this.required = false;
            this._name = name.slice(1, -1);
            break;
          default:
            this.required = true;
            this._name = name;
            break;
        }
        if (this._name.endsWith("...")) {
          this.variadic = true;
          this._name = this._name.slice(0, -3);
        }
      }
      /**
       * Return argument name.
       *
       * @return {string}
       */
      name() {
        return this._name;
      }
      /**
       * @package
       */
      _collectValue(value, previous) {
        if (previous === this.defaultValue || !Array.isArray(previous)) {
          return [value];
        }
        previous.push(value);
        return previous;
      }
      /**
       * Set the default value, and optionally supply the description to be displayed in the help.
       *
       * @param {*} value
       * @param {string} [description]
       * @return {Argument}
       */
      default(value, description) {
        this.defaultValue = value;
        this.defaultValueDescription = description;
        return this;
      }
      /**
       * Set the custom handler for processing CLI command arguments into argument values.
       *
       * @param {Function} [fn]
       * @return {Argument}
       */
      argParser(fn) {
        this.parseArg = fn;
        return this;
      }
      /**
       * Only allow argument value to be one of choices.
       *
       * @param {string[]} values
       * @return {Argument}
       */
      choices(values) {
        this.argChoices = values.slice();
        this.parseArg = (arg, previous) => {
          if (!this.argChoices.includes(arg)) {
            throw new InvalidArgumentError2(
              `Allowed choices are ${this.argChoices.join(", ")}.`
            );
          }
          if (this.variadic) {
            return this._collectValue(arg, previous);
          }
          return arg;
        };
        return this;
      }
      /**
       * Make argument required.
       *
       * @returns {Argument}
       */
      argRequired() {
        this.required = true;
        return this;
      }
      /**
       * Make argument optional.
       *
       * @returns {Argument}
       */
      argOptional() {
        this.required = false;
        return this;
      }
    };
    function humanReadableArgName(arg) {
      const nameOutput = arg.name() + (arg.variadic === true ? "..." : "");
      return arg.required ? "<" + nameOutput + ">" : "[" + nameOutput + "]";
    }
    exports2.Argument = Argument2;
    exports2.humanReadableArgName = humanReadableArgName;
  }
});

// node_modules/commander/lib/help.js
var require_help = __commonJS({
  "node_modules/commander/lib/help.js"(exports2) {
    var { humanReadableArgName } = require_argument();
    var Help2 = class {
      constructor() {
        this.helpWidth = void 0;
        this.minWidthToWrap = 40;
        this.sortSubcommands = false;
        this.sortOptions = false;
        this.showGlobalOptions = false;
      }
      /**
       * prepareContext is called by Commander after applying overrides from `Command.configureHelp()`
       * and just before calling `formatHelp()`.
       *
       * Commander just uses the helpWidth and the rest is provided for optional use by more complex subclasses.
       *
       * @param {{ error?: boolean, helpWidth?: number, outputHasColors?: boolean }} contextOptions
       */
      prepareContext(contextOptions) {
        this.helpWidth = this.helpWidth ?? contextOptions.helpWidth ?? 80;
      }
      /**
       * Get an array of the visible subcommands. Includes a placeholder for the implicit help command, if there is one.
       *
       * @param {Command} cmd
       * @returns {Command[]}
       */
      visibleCommands(cmd) {
        const visibleCommands = cmd.commands.filter((cmd2) => !cmd2._hidden);
        const helpCommand = cmd._getHelpCommand();
        if (helpCommand && !helpCommand._hidden) {
          visibleCommands.push(helpCommand);
        }
        if (this.sortSubcommands) {
          visibleCommands.sort((a, b) => {
            return a.name().localeCompare(b.name());
          });
        }
        return visibleCommands;
      }
      /**
       * Compare options for sort.
       *
       * @param {Option} a
       * @param {Option} b
       * @returns {number}
       */
      compareOptions(a, b) {
        const getSortKey = (option) => {
          return option.short ? option.short.replace(/^-/, "") : option.long.replace(/^--/, "");
        };
        return getSortKey(a).localeCompare(getSortKey(b));
      }
      /**
       * Get an array of the visible options. Includes a placeholder for the implicit help option, if there is one.
       *
       * @param {Command} cmd
       * @returns {Option[]}
       */
      visibleOptions(cmd) {
        const visibleOptions = cmd.options.filter((option) => !option.hidden);
        const helpOption = cmd._getHelpOption();
        if (helpOption && !helpOption.hidden) {
          const removeShort = helpOption.short && cmd._findOption(helpOption.short);
          const removeLong = helpOption.long && cmd._findOption(helpOption.long);
          if (!removeShort && !removeLong) {
            visibleOptions.push(helpOption);
          } else if (helpOption.long && !removeLong) {
            visibleOptions.push(
              cmd.createOption(helpOption.long, helpOption.description)
            );
          } else if (helpOption.short && !removeShort) {
            visibleOptions.push(
              cmd.createOption(helpOption.short, helpOption.description)
            );
          }
        }
        if (this.sortOptions) {
          visibleOptions.sort(this.compareOptions);
        }
        return visibleOptions;
      }
      /**
       * Get an array of the visible global options. (Not including help.)
       *
       * @param {Command} cmd
       * @returns {Option[]}
       */
      visibleGlobalOptions(cmd) {
        if (!this.showGlobalOptions) return [];
        const globalOptions = [];
        for (let ancestorCmd = cmd.parent; ancestorCmd; ancestorCmd = ancestorCmd.parent) {
          const visibleOptions = ancestorCmd.options.filter(
            (option) => !option.hidden
          );
          globalOptions.push(...visibleOptions);
        }
        if (this.sortOptions) {
          globalOptions.sort(this.compareOptions);
        }
        return globalOptions;
      }
      /**
       * Get an array of the arguments if any have a description.
       *
       * @param {Command} cmd
       * @returns {Argument[]}
       */
      visibleArguments(cmd) {
        if (cmd._argsDescription) {
          cmd.registeredArguments.forEach((argument) => {
            argument.description = argument.description || cmd._argsDescription[argument.name()] || "";
          });
        }
        if (cmd.registeredArguments.find((argument) => argument.description)) {
          return cmd.registeredArguments;
        }
        return [];
      }
      /**
       * Get the command term to show in the list of subcommands.
       *
       * @param {Command} cmd
       * @returns {string}
       */
      subcommandTerm(cmd) {
        const args = cmd.registeredArguments.map((arg) => humanReadableArgName(arg)).join(" ");
        return cmd._name + (cmd._aliases[0] ? "|" + cmd._aliases[0] : "") + (cmd.options.length ? " [options]" : "") + // simplistic check for non-help option
        (args ? " " + args : "");
      }
      /**
       * Get the option term to show in the list of options.
       *
       * @param {Option} option
       * @returns {string}
       */
      optionTerm(option) {
        return option.flags;
      }
      /**
       * Get the argument term to show in the list of arguments.
       *
       * @param {Argument} argument
       * @returns {string}
       */
      argumentTerm(argument) {
        return argument.name();
      }
      /**
       * Get the longest command term length.
       *
       * @param {Command} cmd
       * @param {Help} helper
       * @returns {number}
       */
      longestSubcommandTermLength(cmd, helper) {
        return helper.visibleCommands(cmd).reduce((max, command) => {
          return Math.max(
            max,
            this.displayWidth(
              helper.styleSubcommandTerm(helper.subcommandTerm(command))
            )
          );
        }, 0);
      }
      /**
       * Get the longest option term length.
       *
       * @param {Command} cmd
       * @param {Help} helper
       * @returns {number}
       */
      longestOptionTermLength(cmd, helper) {
        return helper.visibleOptions(cmd).reduce((max, option) => {
          return Math.max(
            max,
            this.displayWidth(helper.styleOptionTerm(helper.optionTerm(option)))
          );
        }, 0);
      }
      /**
       * Get the longest global option term length.
       *
       * @param {Command} cmd
       * @param {Help} helper
       * @returns {number}
       */
      longestGlobalOptionTermLength(cmd, helper) {
        return helper.visibleGlobalOptions(cmd).reduce((max, option) => {
          return Math.max(
            max,
            this.displayWidth(helper.styleOptionTerm(helper.optionTerm(option)))
          );
        }, 0);
      }
      /**
       * Get the longest argument term length.
       *
       * @param {Command} cmd
       * @param {Help} helper
       * @returns {number}
       */
      longestArgumentTermLength(cmd, helper) {
        return helper.visibleArguments(cmd).reduce((max, argument) => {
          return Math.max(
            max,
            this.displayWidth(
              helper.styleArgumentTerm(helper.argumentTerm(argument))
            )
          );
        }, 0);
      }
      /**
       * Get the command usage to be displayed at the top of the built-in help.
       *
       * @param {Command} cmd
       * @returns {string}
       */
      commandUsage(cmd) {
        let cmdName = cmd._name;
        if (cmd._aliases[0]) {
          cmdName = cmdName + "|" + cmd._aliases[0];
        }
        let ancestorCmdNames = "";
        for (let ancestorCmd = cmd.parent; ancestorCmd; ancestorCmd = ancestorCmd.parent) {
          ancestorCmdNames = ancestorCmd.name() + " " + ancestorCmdNames;
        }
        return ancestorCmdNames + cmdName + " " + cmd.usage();
      }
      /**
       * Get the description for the command.
       *
       * @param {Command} cmd
       * @returns {string}
       */
      commandDescription(cmd) {
        return cmd.description();
      }
      /**
       * Get the subcommand summary to show in the list of subcommands.
       * (Fallback to description for backwards compatibility.)
       *
       * @param {Command} cmd
       * @returns {string}
       */
      subcommandDescription(cmd) {
        return cmd.summary() || cmd.description();
      }
      /**
       * Get the option description to show in the list of options.
       *
       * @param {Option} option
       * @return {string}
       */
      optionDescription(option) {
        const extraInfo = [];
        if (option.argChoices) {
          extraInfo.push(
            // use stringify to match the display of the default value
            `choices: ${option.argChoices.map((choice) => JSON.stringify(choice)).join(", ")}`
          );
        }
        if (option.defaultValue !== void 0) {
          const showDefault = option.required || option.optional || option.isBoolean() && typeof option.defaultValue === "boolean";
          if (showDefault) {
            extraInfo.push(
              `default: ${option.defaultValueDescription || JSON.stringify(option.defaultValue)}`
            );
          }
        }
        if (option.presetArg !== void 0 && option.optional) {
          extraInfo.push(`preset: ${JSON.stringify(option.presetArg)}`);
        }
        if (option.envVar !== void 0) {
          extraInfo.push(`env: ${option.envVar}`);
        }
        if (extraInfo.length > 0) {
          const extraDescription = `(${extraInfo.join(", ")})`;
          if (option.description) {
            return `${option.description} ${extraDescription}`;
          }
          return extraDescription;
        }
        return option.description;
      }
      /**
       * Get the argument description to show in the list of arguments.
       *
       * @param {Argument} argument
       * @return {string}
       */
      argumentDescription(argument) {
        const extraInfo = [];
        if (argument.argChoices) {
          extraInfo.push(
            // use stringify to match the display of the default value
            `choices: ${argument.argChoices.map((choice) => JSON.stringify(choice)).join(", ")}`
          );
        }
        if (argument.defaultValue !== void 0) {
          extraInfo.push(
            `default: ${argument.defaultValueDescription || JSON.stringify(argument.defaultValue)}`
          );
        }
        if (extraInfo.length > 0) {
          const extraDescription = `(${extraInfo.join(", ")})`;
          if (argument.description) {
            return `${argument.description} ${extraDescription}`;
          }
          return extraDescription;
        }
        return argument.description;
      }
      /**
       * Format a list of items, given a heading and an array of formatted items.
       *
       * @param {string} heading
       * @param {string[]} items
       * @param {Help} helper
       * @returns string[]
       */
      formatItemList(heading, items, helper) {
        if (items.length === 0) return [];
        return [helper.styleTitle(heading), ...items, ""];
      }
      /**
       * Group items by their help group heading.
       *
       * @param {Command[] | Option[]} unsortedItems
       * @param {Command[] | Option[]} visibleItems
       * @param {Function} getGroup
       * @returns {Map<string, Command[] | Option[]>}
       */
      groupItems(unsortedItems, visibleItems, getGroup) {
        const result = /* @__PURE__ */ new Map();
        unsortedItems.forEach((item) => {
          const group = getGroup(item);
          if (!result.has(group)) result.set(group, []);
        });
        visibleItems.forEach((item) => {
          const group = getGroup(item);
          if (!result.has(group)) {
            result.set(group, []);
          }
          result.get(group).push(item);
        });
        return result;
      }
      /**
       * Generate the built-in help text.
       *
       * @param {Command} cmd
       * @param {Help} helper
       * @returns {string}
       */
      formatHelp(cmd, helper) {
        const termWidth = helper.padWidth(cmd, helper);
        const helpWidth = helper.helpWidth ?? 80;
        function callFormatItem(term, description) {
          return helper.formatItem(term, termWidth, description, helper);
        }
        let output = [
          `${helper.styleTitle("Usage:")} ${helper.styleUsage(helper.commandUsage(cmd))}`,
          ""
        ];
        const commandDescription = helper.commandDescription(cmd);
        if (commandDescription.length > 0) {
          output = output.concat([
            helper.boxWrap(
              helper.styleCommandDescription(commandDescription),
              helpWidth
            ),
            ""
          ]);
        }
        const argumentList = helper.visibleArguments(cmd).map((argument) => {
          return callFormatItem(
            helper.styleArgumentTerm(helper.argumentTerm(argument)),
            helper.styleArgumentDescription(helper.argumentDescription(argument))
          );
        });
        output = output.concat(
          this.formatItemList("Arguments:", argumentList, helper)
        );
        const optionGroups = this.groupItems(
          cmd.options,
          helper.visibleOptions(cmd),
          (option) => option.helpGroupHeading ?? "Options:"
        );
        optionGroups.forEach((options, group) => {
          const optionList = options.map((option) => {
            return callFormatItem(
              helper.styleOptionTerm(helper.optionTerm(option)),
              helper.styleOptionDescription(helper.optionDescription(option))
            );
          });
          output = output.concat(this.formatItemList(group, optionList, helper));
        });
        if (helper.showGlobalOptions) {
          const globalOptionList = helper.visibleGlobalOptions(cmd).map((option) => {
            return callFormatItem(
              helper.styleOptionTerm(helper.optionTerm(option)),
              helper.styleOptionDescription(helper.optionDescription(option))
            );
          });
          output = output.concat(
            this.formatItemList("Global Options:", globalOptionList, helper)
          );
        }
        const commandGroups = this.groupItems(
          cmd.commands,
          helper.visibleCommands(cmd),
          (sub) => sub.helpGroup() || "Commands:"
        );
        commandGroups.forEach((commands, group) => {
          const commandList = commands.map((sub) => {
            return callFormatItem(
              helper.styleSubcommandTerm(helper.subcommandTerm(sub)),
              helper.styleSubcommandDescription(helper.subcommandDescription(sub))
            );
          });
          output = output.concat(this.formatItemList(group, commandList, helper));
        });
        return output.join("\n");
      }
      /**
       * Return display width of string, ignoring ANSI escape sequences. Used in padding and wrapping calculations.
       *
       * @param {string} str
       * @returns {number}
       */
      displayWidth(str) {
        return stripColor(str).length;
      }
      /**
       * Style the title for displaying in the help. Called with 'Usage:', 'Options:', etc.
       *
       * @param {string} str
       * @returns {string}
       */
      styleTitle(str) {
        return str;
      }
      styleUsage(str) {
        return str.split(" ").map((word) => {
          if (word === "[options]") return this.styleOptionText(word);
          if (word === "[command]") return this.styleSubcommandText(word);
          if (word[0] === "[" || word[0] === "<")
            return this.styleArgumentText(word);
          return this.styleCommandText(word);
        }).join(" ");
      }
      styleCommandDescription(str) {
        return this.styleDescriptionText(str);
      }
      styleOptionDescription(str) {
        return this.styleDescriptionText(str);
      }
      styleSubcommandDescription(str) {
        return this.styleDescriptionText(str);
      }
      styleArgumentDescription(str) {
        return this.styleDescriptionText(str);
      }
      styleDescriptionText(str) {
        return str;
      }
      styleOptionTerm(str) {
        return this.styleOptionText(str);
      }
      styleSubcommandTerm(str) {
        return str.split(" ").map((word) => {
          if (word === "[options]") return this.styleOptionText(word);
          if (word[0] === "[" || word[0] === "<")
            return this.styleArgumentText(word);
          return this.styleSubcommandText(word);
        }).join(" ");
      }
      styleArgumentTerm(str) {
        return this.styleArgumentText(str);
      }
      styleOptionText(str) {
        return str;
      }
      styleArgumentText(str) {
        return str;
      }
      styleSubcommandText(str) {
        return str;
      }
      styleCommandText(str) {
        return str;
      }
      /**
       * Calculate the pad width from the maximum term length.
       *
       * @param {Command} cmd
       * @param {Help} helper
       * @returns {number}
       */
      padWidth(cmd, helper) {
        return Math.max(
          helper.longestOptionTermLength(cmd, helper),
          helper.longestGlobalOptionTermLength(cmd, helper),
          helper.longestSubcommandTermLength(cmd, helper),
          helper.longestArgumentTermLength(cmd, helper)
        );
      }
      /**
       * Detect manually wrapped and indented strings by checking for line break followed by whitespace.
       *
       * @param {string} str
       * @returns {boolean}
       */
      preformatted(str) {
        return /\n[^\S\r\n]/.test(str);
      }
      /**
       * Format the "item", which consists of a term and description. Pad the term and wrap the description, indenting the following lines.
       *
       * So "TTT", 5, "DDD DDDD DD DDD" might be formatted for this.helpWidth=17 like so:
       *   TTT  DDD DDDD
       *        DD DDD
       *
       * @param {string} term
       * @param {number} termWidth
       * @param {string} description
       * @param {Help} helper
       * @returns {string}
       */
      formatItem(term, termWidth, description, helper) {
        const itemIndent = 2;
        const itemIndentStr = " ".repeat(itemIndent);
        if (!description) return itemIndentStr + term;
        const paddedTerm = term.padEnd(
          termWidth + term.length - helper.displayWidth(term)
        );
        const spacerWidth = 2;
        const helpWidth = this.helpWidth ?? 80;
        const remainingWidth = helpWidth - termWidth - spacerWidth - itemIndent;
        let formattedDescription;
        if (remainingWidth < this.minWidthToWrap || helper.preformatted(description)) {
          formattedDescription = description;
        } else {
          const wrappedDescription = helper.boxWrap(description, remainingWidth);
          formattedDescription = wrappedDescription.replace(
            /\n/g,
            "\n" + " ".repeat(termWidth + spacerWidth)
          );
        }
        return itemIndentStr + paddedTerm + " ".repeat(spacerWidth) + formattedDescription.replace(/\n/g, `
${itemIndentStr}`);
      }
      /**
       * Wrap a string at whitespace, preserving existing line breaks.
       * Wrapping is skipped if the width is less than `minWidthToWrap`.
       *
       * @param {string} str
       * @param {number} width
       * @returns {string}
       */
      boxWrap(str, width) {
        if (width < this.minWidthToWrap) return str;
        const rawLines = str.split(/\r\n|\n/);
        const chunkPattern = /[\s]*[^\s]+/g;
        const wrappedLines = [];
        rawLines.forEach((line) => {
          const chunks = line.match(chunkPattern);
          if (chunks === null) {
            wrappedLines.push("");
            return;
          }
          let sumChunks = [chunks.shift()];
          let sumWidth = this.displayWidth(sumChunks[0]);
          chunks.forEach((chunk) => {
            const visibleWidth = this.displayWidth(chunk);
            if (sumWidth + visibleWidth <= width) {
              sumChunks.push(chunk);
              sumWidth += visibleWidth;
              return;
            }
            wrappedLines.push(sumChunks.join(""));
            const nextChunk = chunk.trimStart();
            sumChunks = [nextChunk];
            sumWidth = this.displayWidth(nextChunk);
          });
          wrappedLines.push(sumChunks.join(""));
        });
        return wrappedLines.join("\n");
      }
    };
    function stripColor(str) {
      const sgrPattern = /\x1b\[\d*(;\d*)*m/g;
      return str.replace(sgrPattern, "");
    }
    exports2.Help = Help2;
    exports2.stripColor = stripColor;
  }
});

// node_modules/commander/lib/option.js
var require_option = __commonJS({
  "node_modules/commander/lib/option.js"(exports2) {
    var { InvalidArgumentError: InvalidArgumentError2 } = require_error();
    var Option2 = class {
      /**
       * Initialize a new `Option` with the given `flags` and `description`.
       *
       * @param {string} flags
       * @param {string} [description]
       */
      constructor(flags, description) {
        this.flags = flags;
        this.description = description || "";
        this.required = flags.includes("<");
        this.optional = flags.includes("[");
        this.variadic = /\w\.\.\.[>\]]$/.test(flags);
        this.mandatory = false;
        const optionFlags = splitOptionFlags(flags);
        this.short = optionFlags.shortFlag;
        this.long = optionFlags.longFlag;
        this.negate = false;
        if (this.long) {
          this.negate = this.long.startsWith("--no-");
        }
        this.defaultValue = void 0;
        this.defaultValueDescription = void 0;
        this.presetArg = void 0;
        this.envVar = void 0;
        this.parseArg = void 0;
        this.hidden = false;
        this.argChoices = void 0;
        this.conflictsWith = [];
        this.implied = void 0;
        this.helpGroupHeading = void 0;
      }
      /**
       * Set the default value, and optionally supply the description to be displayed in the help.
       *
       * @param {*} value
       * @param {string} [description]
       * @return {Option}
       */
      default(value, description) {
        this.defaultValue = value;
        this.defaultValueDescription = description;
        return this;
      }
      /**
       * Preset to use when option used without option-argument, especially optional but also boolean and negated.
       * The custom processing (parseArg) is called.
       *
       * @example
       * new Option('--color').default('GREYSCALE').preset('RGB');
       * new Option('--donate [amount]').preset('20').argParser(parseFloat);
       *
       * @param {*} arg
       * @return {Option}
       */
      preset(arg) {
        this.presetArg = arg;
        return this;
      }
      /**
       * Add option name(s) that conflict with this option.
       * An error will be displayed if conflicting options are found during parsing.
       *
       * @example
       * new Option('--rgb').conflicts('cmyk');
       * new Option('--js').conflicts(['ts', 'jsx']);
       *
       * @param {(string | string[])} names
       * @return {Option}
       */
      conflicts(names) {
        this.conflictsWith = this.conflictsWith.concat(names);
        return this;
      }
      /**
       * Specify implied option values for when this option is set and the implied options are not.
       *
       * The custom processing (parseArg) is not called on the implied values.
       *
       * @example
       * program
       *   .addOption(new Option('--log', 'write logging information to file'))
       *   .addOption(new Option('--trace', 'log extra details').implies({ log: 'trace.txt' }));
       *
       * @param {object} impliedOptionValues
       * @return {Option}
       */
      implies(impliedOptionValues) {
        let newImplied = impliedOptionValues;
        if (typeof impliedOptionValues === "string") {
          newImplied = { [impliedOptionValues]: true };
        }
        this.implied = Object.assign(this.implied || {}, newImplied);
        return this;
      }
      /**
       * Set environment variable to check for option value.
       *
       * An environment variable is only used if when processed the current option value is
       * undefined, or the source of the current value is 'default' or 'config' or 'env'.
       *
       * @param {string} name
       * @return {Option}
       */
      env(name) {
        this.envVar = name;
        return this;
      }
      /**
       * Set the custom handler for processing CLI option arguments into option values.
       *
       * @param {Function} [fn]
       * @return {Option}
       */
      argParser(fn) {
        this.parseArg = fn;
        return this;
      }
      /**
       * Whether the option is mandatory and must have a value after parsing.
       *
       * @param {boolean} [mandatory=true]
       * @return {Option}
       */
      makeOptionMandatory(mandatory = true) {
        this.mandatory = !!mandatory;
        return this;
      }
      /**
       * Hide option in help.
       *
       * @param {boolean} [hide=true]
       * @return {Option}
       */
      hideHelp(hide = true) {
        this.hidden = !!hide;
        return this;
      }
      /**
       * @package
       */
      _collectValue(value, previous) {
        if (previous === this.defaultValue || !Array.isArray(previous)) {
          return [value];
        }
        previous.push(value);
        return previous;
      }
      /**
       * Only allow option value to be one of choices.
       *
       * @param {string[]} values
       * @return {Option}
       */
      choices(values) {
        this.argChoices = values.slice();
        this.parseArg = (arg, previous) => {
          if (!this.argChoices.includes(arg)) {
            throw new InvalidArgumentError2(
              `Allowed choices are ${this.argChoices.join(", ")}.`
            );
          }
          if (this.variadic) {
            return this._collectValue(arg, previous);
          }
          return arg;
        };
        return this;
      }
      /**
       * Return option name.
       *
       * @return {string}
       */
      name() {
        if (this.long) {
          return this.long.replace(/^--/, "");
        }
        return this.short.replace(/^-/, "");
      }
      /**
       * Return option name, in a camelcase format that can be used
       * as an object attribute key.
       *
       * @return {string}
       */
      attributeName() {
        if (this.negate) {
          return camelcase(this.name().replace(/^no-/, ""));
        }
        return camelcase(this.name());
      }
      /**
       * Set the help group heading.
       *
       * @param {string} heading
       * @return {Option}
       */
      helpGroup(heading) {
        this.helpGroupHeading = heading;
        return this;
      }
      /**
       * Check if `arg` matches the short or long flag.
       *
       * @param {string} arg
       * @return {boolean}
       * @package
       */
      is(arg) {
        return this.short === arg || this.long === arg;
      }
      /**
       * Return whether a boolean option.
       *
       * Options are one of boolean, negated, required argument, or optional argument.
       *
       * @return {boolean}
       * @package
       */
      isBoolean() {
        return !this.required && !this.optional && !this.negate;
      }
    };
    var DualOptions = class {
      /**
       * @param {Option[]} options
       */
      constructor(options) {
        this.positiveOptions = /* @__PURE__ */ new Map();
        this.negativeOptions = /* @__PURE__ */ new Map();
        this.dualOptions = /* @__PURE__ */ new Set();
        options.forEach((option) => {
          if (option.negate) {
            this.negativeOptions.set(option.attributeName(), option);
          } else {
            this.positiveOptions.set(option.attributeName(), option);
          }
        });
        this.negativeOptions.forEach((value, key) => {
          if (this.positiveOptions.has(key)) {
            this.dualOptions.add(key);
          }
        });
      }
      /**
       * Did the value come from the option, and not from possible matching dual option?
       *
       * @param {*} value
       * @param {Option} option
       * @returns {boolean}
       */
      valueFromOption(value, option) {
        const optionKey = option.attributeName();
        if (!this.dualOptions.has(optionKey)) return true;
        const preset = this.negativeOptions.get(optionKey).presetArg;
        const negativeValue = preset !== void 0 ? preset : false;
        return option.negate === (negativeValue === value);
      }
    };
    function camelcase(str) {
      return str.split("-").reduce((str2, word) => {
        return str2 + word[0].toUpperCase() + word.slice(1);
      });
    }
    function splitOptionFlags(flags) {
      let shortFlag;
      let longFlag;
      const shortFlagExp = /^-[^-]$/;
      const longFlagExp = /^--[^-]/;
      const flagParts = flags.split(/[ |,]+/).concat("guard");
      if (shortFlagExp.test(flagParts[0])) shortFlag = flagParts.shift();
      if (longFlagExp.test(flagParts[0])) longFlag = flagParts.shift();
      if (!shortFlag && shortFlagExp.test(flagParts[0]))
        shortFlag = flagParts.shift();
      if (!shortFlag && longFlagExp.test(flagParts[0])) {
        shortFlag = longFlag;
        longFlag = flagParts.shift();
      }
      if (flagParts[0].startsWith("-")) {
        const unsupportedFlag = flagParts[0];
        const baseError = `option creation failed due to '${unsupportedFlag}' in option flags '${flags}'`;
        if (/^-[^-][^-]/.test(unsupportedFlag))
          throw new Error(
            `${baseError}
- a short flag is a single dash and a single character
  - either use a single dash and a single character (for a short flag)
  - or use a double dash for a long option (and can have two, like '--ws, --workspace')`
          );
        if (shortFlagExp.test(unsupportedFlag))
          throw new Error(`${baseError}
- too many short flags`);
        if (longFlagExp.test(unsupportedFlag))
          throw new Error(`${baseError}
- too many long flags`);
        throw new Error(`${baseError}
- unrecognised flag format`);
      }
      if (shortFlag === void 0 && longFlag === void 0)
        throw new Error(
          `option creation failed due to no flags found in '${flags}'.`
        );
      return { shortFlag, longFlag };
    }
    exports2.Option = Option2;
    exports2.DualOptions = DualOptions;
  }
});

// node_modules/commander/lib/suggestSimilar.js
var require_suggestSimilar = __commonJS({
  "node_modules/commander/lib/suggestSimilar.js"(exports2) {
    var maxDistance = 3;
    function editDistance(a, b) {
      if (Math.abs(a.length - b.length) > maxDistance)
        return Math.max(a.length, b.length);
      const d = [];
      for (let i = 0; i <= a.length; i++) {
        d[i] = [i];
      }
      for (let j = 0; j <= b.length; j++) {
        d[0][j] = j;
      }
      for (let j = 1; j <= b.length; j++) {
        for (let i = 1; i <= a.length; i++) {
          let cost = 1;
          if (a[i - 1] === b[j - 1]) {
            cost = 0;
          } else {
            cost = 1;
          }
          d[i][j] = Math.min(
            d[i - 1][j] + 1,
            // deletion
            d[i][j - 1] + 1,
            // insertion
            d[i - 1][j - 1] + cost
            // substitution
          );
          if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
            d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
          }
        }
      }
      return d[a.length][b.length];
    }
    function suggestSimilar(word, candidates) {
      if (!candidates || candidates.length === 0) return "";
      candidates = Array.from(new Set(candidates));
      const searchingOptions = word.startsWith("--");
      if (searchingOptions) {
        word = word.slice(2);
        candidates = candidates.map((candidate) => candidate.slice(2));
      }
      let similar = [];
      let bestDistance = maxDistance;
      const minSimilarity = 0.4;
      candidates.forEach((candidate) => {
        if (candidate.length <= 1) return;
        const distance = editDistance(word, candidate);
        const length = Math.max(word.length, candidate.length);
        const similarity = (length - distance) / length;
        if (similarity > minSimilarity) {
          if (distance < bestDistance) {
            bestDistance = distance;
            similar = [candidate];
          } else if (distance === bestDistance) {
            similar.push(candidate);
          }
        }
      });
      similar.sort((a, b) => a.localeCompare(b));
      if (searchingOptions) {
        similar = similar.map((candidate) => `--${candidate}`);
      }
      if (similar.length > 1) {
        return `
(Did you mean one of ${similar.join(", ")}?)`;
      }
      if (similar.length === 1) {
        return `
(Did you mean ${similar[0]}?)`;
      }
      return "";
    }
    exports2.suggestSimilar = suggestSimilar;
  }
});

// node_modules/commander/lib/command.js
var require_command = __commonJS({
  "node_modules/commander/lib/command.js"(exports2) {
    var EventEmitter4 = require("node:events").EventEmitter;
    var childProcess = require("node:child_process");
    var path6 = require("node:path");
    var fs9 = require("node:fs");
    var process2 = require("node:process");
    var { Argument: Argument2, humanReadableArgName } = require_argument();
    var { CommanderError: CommanderError2 } = require_error();
    var { Help: Help2, stripColor } = require_help();
    var { Option: Option2, DualOptions } = require_option();
    var { suggestSimilar } = require_suggestSimilar();
    var Command2 = class _Command extends EventEmitter4 {
      /**
       * Initialize a new `Command`.
       *
       * @param {string} [name]
       */
      constructor(name) {
        super();
        this.commands = [];
        this.options = [];
        this.parent = null;
        this._allowUnknownOption = false;
        this._allowExcessArguments = false;
        this.registeredArguments = [];
        this._args = this.registeredArguments;
        this.args = [];
        this.rawArgs = [];
        this.processedArgs = [];
        this._scriptPath = null;
        this._name = name || "";
        this._optionValues = {};
        this._optionValueSources = {};
        this._storeOptionsAsProperties = false;
        this._actionHandler = null;
        this._executableHandler = false;
        this._executableFile = null;
        this._executableDir = null;
        this._defaultCommandName = null;
        this._exitCallback = null;
        this._aliases = [];
        this._combineFlagAndOptionalValue = true;
        this._description = "";
        this._summary = "";
        this._argsDescription = void 0;
        this._enablePositionalOptions = false;
        this._passThroughOptions = false;
        this._lifeCycleHooks = {};
        this._showHelpAfterError = false;
        this._showSuggestionAfterError = true;
        this._savedState = null;
        this._outputConfiguration = {
          writeOut: (str) => process2.stdout.write(str),
          writeErr: (str) => process2.stderr.write(str),
          outputError: (str, write) => write(str),
          getOutHelpWidth: () => process2.stdout.isTTY ? process2.stdout.columns : void 0,
          getErrHelpWidth: () => process2.stderr.isTTY ? process2.stderr.columns : void 0,
          getOutHasColors: () => useColor() ?? (process2.stdout.isTTY && process2.stdout.hasColors?.()),
          getErrHasColors: () => useColor() ?? (process2.stderr.isTTY && process2.stderr.hasColors?.()),
          stripColor: (str) => stripColor(str)
        };
        this._hidden = false;
        this._helpOption = void 0;
        this._addImplicitHelpCommand = void 0;
        this._helpCommand = void 0;
        this._helpConfiguration = {};
        this._helpGroupHeading = void 0;
        this._defaultCommandGroup = void 0;
        this._defaultOptionGroup = void 0;
      }
      /**
       * Copy settings that are useful to have in common across root command and subcommands.
       *
       * (Used internally when adding a command using `.command()` so subcommands inherit parent settings.)
       *
       * @param {Command} sourceCommand
       * @return {Command} `this` command for chaining
       */
      copyInheritedSettings(sourceCommand) {
        this._outputConfiguration = sourceCommand._outputConfiguration;
        this._helpOption = sourceCommand._helpOption;
        this._helpCommand = sourceCommand._helpCommand;
        this._helpConfiguration = sourceCommand._helpConfiguration;
        this._exitCallback = sourceCommand._exitCallback;
        this._storeOptionsAsProperties = sourceCommand._storeOptionsAsProperties;
        this._combineFlagAndOptionalValue = sourceCommand._combineFlagAndOptionalValue;
        this._allowExcessArguments = sourceCommand._allowExcessArguments;
        this._enablePositionalOptions = sourceCommand._enablePositionalOptions;
        this._showHelpAfterError = sourceCommand._showHelpAfterError;
        this._showSuggestionAfterError = sourceCommand._showSuggestionAfterError;
        return this;
      }
      /**
       * @returns {Command[]}
       * @private
       */
      _getCommandAndAncestors() {
        const result = [];
        for (let command = this; command; command = command.parent) {
          result.push(command);
        }
        return result;
      }
      /**
       * Define a command.
       *
       * There are two styles of command: pay attention to where to put the description.
       *
       * @example
       * // Command implemented using action handler (description is supplied separately to `.command`)
       * program
       *   .command('clone <source> [destination]')
       *   .description('clone a repository into a newly created directory')
       *   .action((source, destination) => {
       *     console.log('clone command called');
       *   });
       *
       * // Command implemented using separate executable file (description is second parameter to `.command`)
       * program
       *   .command('start <service>', 'start named service')
       *   .command('stop [service]', 'stop named service, or all if no name supplied');
       *
       * @param {string} nameAndArgs - command name and arguments, args are `<required>` or `[optional]` and last may also be `variadic...`
       * @param {(object | string)} [actionOptsOrExecDesc] - configuration options (for action), or description (for executable)
       * @param {object} [execOpts] - configuration options (for executable)
       * @return {Command} returns new command for action handler, or `this` for executable command
       */
      command(nameAndArgs, actionOptsOrExecDesc, execOpts) {
        let desc = actionOptsOrExecDesc;
        let opts = execOpts;
        if (typeof desc === "object" && desc !== null) {
          opts = desc;
          desc = null;
        }
        opts = opts || {};
        const [, name, args] = nameAndArgs.match(/([^ ]+) *(.*)/);
        const cmd = this.createCommand(name);
        if (desc) {
          cmd.description(desc);
          cmd._executableHandler = true;
        }
        if (opts.isDefault) this._defaultCommandName = cmd._name;
        cmd._hidden = !!(opts.noHelp || opts.hidden);
        cmd._executableFile = opts.executableFile || null;
        if (args) cmd.arguments(args);
        this._registerCommand(cmd);
        cmd.parent = this;
        cmd.copyInheritedSettings(this);
        if (desc) return this;
        return cmd;
      }
      /**
       * Factory routine to create a new unattached command.
       *
       * See .command() for creating an attached subcommand, which uses this routine to
       * create the command. You can override createCommand to customise subcommands.
       *
       * @param {string} [name]
       * @return {Command} new command
       */
      createCommand(name) {
        return new _Command(name);
      }
      /**
       * You can customise the help with a subclass of Help by overriding createHelp,
       * or by overriding Help properties using configureHelp().
       *
       * @return {Help}
       */
      createHelp() {
        return Object.assign(new Help2(), this.configureHelp());
      }
      /**
       * You can customise the help by overriding Help properties using configureHelp(),
       * or with a subclass of Help by overriding createHelp().
       *
       * @param {object} [configuration] - configuration options
       * @return {(Command | object)} `this` command for chaining, or stored configuration
       */
      configureHelp(configuration) {
        if (configuration === void 0) return this._helpConfiguration;
        this._helpConfiguration = configuration;
        return this;
      }
      /**
       * The default output goes to stdout and stderr. You can customise this for special
       * applications. You can also customise the display of errors by overriding outputError.
       *
       * The configuration properties are all functions:
       *
       *     // change how output being written, defaults to stdout and stderr
       *     writeOut(str)
       *     writeErr(str)
       *     // change how output being written for errors, defaults to writeErr
       *     outputError(str, write) // used for displaying errors and not used for displaying help
       *     // specify width for wrapping help
       *     getOutHelpWidth()
       *     getErrHelpWidth()
       *     // color support, currently only used with Help
       *     getOutHasColors()
       *     getErrHasColors()
       *     stripColor() // used to remove ANSI escape codes if output does not have colors
       *
       * @param {object} [configuration] - configuration options
       * @return {(Command | object)} `this` command for chaining, or stored configuration
       */
      configureOutput(configuration) {
        if (configuration === void 0) return this._outputConfiguration;
        this._outputConfiguration = {
          ...this._outputConfiguration,
          ...configuration
        };
        return this;
      }
      /**
       * Display the help or a custom message after an error occurs.
       *
       * @param {(boolean|string)} [displayHelp]
       * @return {Command} `this` command for chaining
       */
      showHelpAfterError(displayHelp = true) {
        if (typeof displayHelp !== "string") displayHelp = !!displayHelp;
        this._showHelpAfterError = displayHelp;
        return this;
      }
      /**
       * Display suggestion of similar commands for unknown commands, or options for unknown options.
       *
       * @param {boolean} [displaySuggestion]
       * @return {Command} `this` command for chaining
       */
      showSuggestionAfterError(displaySuggestion = true) {
        this._showSuggestionAfterError = !!displaySuggestion;
        return this;
      }
      /**
       * Add a prepared subcommand.
       *
       * See .command() for creating an attached subcommand which inherits settings from its parent.
       *
       * @param {Command} cmd - new subcommand
       * @param {object} [opts] - configuration options
       * @return {Command} `this` command for chaining
       */
      addCommand(cmd, opts) {
        if (!cmd._name) {
          throw new Error(`Command passed to .addCommand() must have a name
- specify the name in Command constructor or using .name()`);
        }
        opts = opts || {};
        if (opts.isDefault) this._defaultCommandName = cmd._name;
        if (opts.noHelp || opts.hidden) cmd._hidden = true;
        this._registerCommand(cmd);
        cmd.parent = this;
        cmd._checkForBrokenPassThrough();
        return this;
      }
      /**
       * Factory routine to create a new unattached argument.
       *
       * See .argument() for creating an attached argument, which uses this routine to
       * create the argument. You can override createArgument to return a custom argument.
       *
       * @param {string} name
       * @param {string} [description]
       * @return {Argument} new argument
       */
      createArgument(name, description) {
        return new Argument2(name, description);
      }
      /**
       * Define argument syntax for command.
       *
       * The default is that the argument is required, and you can explicitly
       * indicate this with <> around the name. Put [] around the name for an optional argument.
       *
       * @example
       * program.argument('<input-file>');
       * program.argument('[output-file]');
       *
       * @param {string} name
       * @param {string} [description]
       * @param {(Function|*)} [parseArg] - custom argument processing function or default value
       * @param {*} [defaultValue]
       * @return {Command} `this` command for chaining
       */
      argument(name, description, parseArg, defaultValue) {
        const argument = this.createArgument(name, description);
        if (typeof parseArg === "function") {
          argument.default(defaultValue).argParser(parseArg);
        } else {
          argument.default(parseArg);
        }
        this.addArgument(argument);
        return this;
      }
      /**
       * Define argument syntax for command, adding multiple at once (without descriptions).
       *
       * See also .argument().
       *
       * @example
       * program.arguments('<cmd> [env]');
       *
       * @param {string} names
       * @return {Command} `this` command for chaining
       */
      arguments(names) {
        names.trim().split(/ +/).forEach((detail) => {
          this.argument(detail);
        });
        return this;
      }
      /**
       * Define argument syntax for command, adding a prepared argument.
       *
       * @param {Argument} argument
       * @return {Command} `this` command for chaining
       */
      addArgument(argument) {
        const previousArgument = this.registeredArguments.slice(-1)[0];
        if (previousArgument?.variadic) {
          throw new Error(
            `only the last argument can be variadic '${previousArgument.name()}'`
          );
        }
        if (argument.required && argument.defaultValue !== void 0 && argument.parseArg === void 0) {
          throw new Error(
            `a default value for a required argument is never used: '${argument.name()}'`
          );
        }
        this.registeredArguments.push(argument);
        return this;
      }
      /**
       * Customise or override default help command. By default a help command is automatically added if your command has subcommands.
       *
       * @example
       *    program.helpCommand('help [cmd]');
       *    program.helpCommand('help [cmd]', 'show help');
       *    program.helpCommand(false); // suppress default help command
       *    program.helpCommand(true); // add help command even if no subcommands
       *
       * @param {string|boolean} enableOrNameAndArgs - enable with custom name and/or arguments, or boolean to override whether added
       * @param {string} [description] - custom description
       * @return {Command} `this` command for chaining
       */
      helpCommand(enableOrNameAndArgs, description) {
        if (typeof enableOrNameAndArgs === "boolean") {
          this._addImplicitHelpCommand = enableOrNameAndArgs;
          if (enableOrNameAndArgs && this._defaultCommandGroup) {
            this._initCommandGroup(this._getHelpCommand());
          }
          return this;
        }
        const nameAndArgs = enableOrNameAndArgs ?? "help [command]";
        const [, helpName, helpArgs] = nameAndArgs.match(/([^ ]+) *(.*)/);
        const helpDescription = description ?? "display help for command";
        const helpCommand = this.createCommand(helpName);
        helpCommand.helpOption(false);
        if (helpArgs) helpCommand.arguments(helpArgs);
        if (helpDescription) helpCommand.description(helpDescription);
        this._addImplicitHelpCommand = true;
        this._helpCommand = helpCommand;
        if (enableOrNameAndArgs || description) this._initCommandGroup(helpCommand);
        return this;
      }
      /**
       * Add prepared custom help command.
       *
       * @param {(Command|string|boolean)} helpCommand - custom help command, or deprecated enableOrNameAndArgs as for `.helpCommand()`
       * @param {string} [deprecatedDescription] - deprecated custom description used with custom name only
       * @return {Command} `this` command for chaining
       */
      addHelpCommand(helpCommand, deprecatedDescription) {
        if (typeof helpCommand !== "object") {
          this.helpCommand(helpCommand, deprecatedDescription);
          return this;
        }
        this._addImplicitHelpCommand = true;
        this._helpCommand = helpCommand;
        this._initCommandGroup(helpCommand);
        return this;
      }
      /**
       * Lazy create help command.
       *
       * @return {(Command|null)}
       * @package
       */
      _getHelpCommand() {
        const hasImplicitHelpCommand = this._addImplicitHelpCommand ?? (this.commands.length && !this._actionHandler && !this._findCommand("help"));
        if (hasImplicitHelpCommand) {
          if (this._helpCommand === void 0) {
            this.helpCommand(void 0, void 0);
          }
          return this._helpCommand;
        }
        return null;
      }
      /**
       * Add hook for life cycle event.
       *
       * @param {string} event
       * @param {Function} listener
       * @return {Command} `this` command for chaining
       */
      hook(event, listener) {
        const allowedValues = ["preSubcommand", "preAction", "postAction"];
        if (!allowedValues.includes(event)) {
          throw new Error(`Unexpected value for event passed to hook : '${event}'.
Expecting one of '${allowedValues.join("', '")}'`);
        }
        if (this._lifeCycleHooks[event]) {
          this._lifeCycleHooks[event].push(listener);
        } else {
          this._lifeCycleHooks[event] = [listener];
        }
        return this;
      }
      /**
       * Register callback to use as replacement for calling process.exit.
       *
       * @param {Function} [fn] optional callback which will be passed a CommanderError, defaults to throwing
       * @return {Command} `this` command for chaining
       */
      exitOverride(fn) {
        if (fn) {
          this._exitCallback = fn;
        } else {
          this._exitCallback = (err) => {
            if (err.code !== "commander.executeSubCommandAsync") {
              throw err;
            } else {
            }
          };
        }
        return this;
      }
      /**
       * Call process.exit, and _exitCallback if defined.
       *
       * @param {number} exitCode exit code for using with process.exit
       * @param {string} code an id string representing the error
       * @param {string} message human-readable description of the error
       * @return never
       * @private
       */
      _exit(exitCode, code, message) {
        if (this._exitCallback) {
          this._exitCallback(new CommanderError2(exitCode, code, message));
        }
        process2.exit(exitCode);
      }
      /**
       * Register callback `fn` for the command.
       *
       * @example
       * program
       *   .command('serve')
       *   .description('start service')
       *   .action(function() {
       *      // do work here
       *   });
       *
       * @param {Function} fn
       * @return {Command} `this` command for chaining
       */
      action(fn) {
        const listener = (args) => {
          const expectedArgsCount = this.registeredArguments.length;
          const actionArgs = args.slice(0, expectedArgsCount);
          if (this._storeOptionsAsProperties) {
            actionArgs[expectedArgsCount] = this;
          } else {
            actionArgs[expectedArgsCount] = this.opts();
          }
          actionArgs.push(this);
          return fn.apply(this, actionArgs);
        };
        this._actionHandler = listener;
        return this;
      }
      /**
       * Factory routine to create a new unattached option.
       *
       * See .option() for creating an attached option, which uses this routine to
       * create the option. You can override createOption to return a custom option.
       *
       * @param {string} flags
       * @param {string} [description]
       * @return {Option} new option
       */
      createOption(flags, description) {
        return new Option2(flags, description);
      }
      /**
       * Wrap parseArgs to catch 'commander.invalidArgument'.
       *
       * @param {(Option | Argument)} target
       * @param {string} value
       * @param {*} previous
       * @param {string} invalidArgumentMessage
       * @private
       */
      _callParseArg(target, value, previous, invalidArgumentMessage) {
        try {
          return target.parseArg(value, previous);
        } catch (err) {
          if (err.code === "commander.invalidArgument") {
            const message = `${invalidArgumentMessage} ${err.message}`;
            this.error(message, { exitCode: err.exitCode, code: err.code });
          }
          throw err;
        }
      }
      /**
       * Check for option flag conflicts.
       * Register option if no conflicts found, or throw on conflict.
       *
       * @param {Option} option
       * @private
       */
      _registerOption(option) {
        const matchingOption = option.short && this._findOption(option.short) || option.long && this._findOption(option.long);
        if (matchingOption) {
          const matchingFlag = option.long && this._findOption(option.long) ? option.long : option.short;
          throw new Error(`Cannot add option '${option.flags}'${this._name && ` to command '${this._name}'`} due to conflicting flag '${matchingFlag}'
-  already used by option '${matchingOption.flags}'`);
        }
        this._initOptionGroup(option);
        this.options.push(option);
      }
      /**
       * Check for command name and alias conflicts with existing commands.
       * Register command if no conflicts found, or throw on conflict.
       *
       * @param {Command} command
       * @private
       */
      _registerCommand(command) {
        const knownBy = (cmd) => {
          return [cmd.name()].concat(cmd.aliases());
        };
        const alreadyUsed = knownBy(command).find(
          (name) => this._findCommand(name)
        );
        if (alreadyUsed) {
          const existingCmd = knownBy(this._findCommand(alreadyUsed)).join("|");
          const newCmd = knownBy(command).join("|");
          throw new Error(
            `cannot add command '${newCmd}' as already have command '${existingCmd}'`
          );
        }
        this._initCommandGroup(command);
        this.commands.push(command);
      }
      /**
       * Add an option.
       *
       * @param {Option} option
       * @return {Command} `this` command for chaining
       */
      addOption(option) {
        this._registerOption(option);
        const oname = option.name();
        const name = option.attributeName();
        if (option.negate) {
          const positiveLongFlag = option.long.replace(/^--no-/, "--");
          if (!this._findOption(positiveLongFlag)) {
            this.setOptionValueWithSource(
              name,
              option.defaultValue === void 0 ? true : option.defaultValue,
              "default"
            );
          }
        } else if (option.defaultValue !== void 0) {
          this.setOptionValueWithSource(name, option.defaultValue, "default");
        }
        const handleOptionValue = (val, invalidValueMessage, valueSource) => {
          if (val == null && option.presetArg !== void 0) {
            val = option.presetArg;
          }
          const oldValue = this.getOptionValue(name);
          if (val !== null && option.parseArg) {
            val = this._callParseArg(option, val, oldValue, invalidValueMessage);
          } else if (val !== null && option.variadic) {
            val = option._collectValue(val, oldValue);
          }
          if (val == null) {
            if (option.negate) {
              val = false;
            } else if (option.isBoolean() || option.optional) {
              val = true;
            } else {
              val = "";
            }
          }
          this.setOptionValueWithSource(name, val, valueSource);
        };
        this.on("option:" + oname, (val) => {
          const invalidValueMessage = `error: option '${option.flags}' argument '${val}' is invalid.`;
          handleOptionValue(val, invalidValueMessage, "cli");
        });
        if (option.envVar) {
          this.on("optionEnv:" + oname, (val) => {
            const invalidValueMessage = `error: option '${option.flags}' value '${val}' from env '${option.envVar}' is invalid.`;
            handleOptionValue(val, invalidValueMessage, "env");
          });
        }
        return this;
      }
      /**
       * Internal implementation shared by .option() and .requiredOption()
       *
       * @return {Command} `this` command for chaining
       * @private
       */
      _optionEx(config, flags, description, fn, defaultValue) {
        if (typeof flags === "object" && flags instanceof Option2) {
          throw new Error(
            "To add an Option object use addOption() instead of option() or requiredOption()"
          );
        }
        const option = this.createOption(flags, description);
        option.makeOptionMandatory(!!config.mandatory);
        if (typeof fn === "function") {
          option.default(defaultValue).argParser(fn);
        } else if (fn instanceof RegExp) {
          const regex = fn;
          fn = (val, def) => {
            const m = regex.exec(val);
            return m ? m[0] : def;
          };
          option.default(defaultValue).argParser(fn);
        } else {
          option.default(fn);
        }
        return this.addOption(option);
      }
      /**
       * Define option with `flags`, `description`, and optional argument parsing function or `defaultValue` or both.
       *
       * The `flags` string contains the short and/or long flags, separated by comma, a pipe or space. A required
       * option-argument is indicated by `<>` and an optional option-argument by `[]`.
       *
       * See the README for more details, and see also addOption() and requiredOption().
       *
       * @example
       * program
       *     .option('-p, --pepper', 'add pepper')
       *     .option('--pt, --pizza-type <TYPE>', 'type of pizza') // required option-argument
       *     .option('-c, --cheese [CHEESE]', 'add extra cheese', 'mozzarella') // optional option-argument with default
       *     .option('-t, --tip <VALUE>', 'add tip to purchase cost', parseFloat) // custom parse function
       *
       * @param {string} flags
       * @param {string} [description]
       * @param {(Function|*)} [parseArg] - custom option processing function or default value
       * @param {*} [defaultValue]
       * @return {Command} `this` command for chaining
       */
      option(flags, description, parseArg, defaultValue) {
        return this._optionEx({}, flags, description, parseArg, defaultValue);
      }
      /**
       * Add a required option which must have a value after parsing. This usually means
       * the option must be specified on the command line. (Otherwise the same as .option().)
       *
       * The `flags` string contains the short and/or long flags, separated by comma, a pipe or space.
       *
       * @param {string} flags
       * @param {string} [description]
       * @param {(Function|*)} [parseArg] - custom option processing function or default value
       * @param {*} [defaultValue]
       * @return {Command} `this` command for chaining
       */
      requiredOption(flags, description, parseArg, defaultValue) {
        return this._optionEx(
          { mandatory: true },
          flags,
          description,
          parseArg,
          defaultValue
        );
      }
      /**
       * Alter parsing of short flags with optional values.
       *
       * @example
       * // for `.option('-f,--flag [value]'):
       * program.combineFlagAndOptionalValue(true);  // `-f80` is treated like `--flag=80`, this is the default behaviour
       * program.combineFlagAndOptionalValue(false) // `-fb` is treated like `-f -b`
       *
       * @param {boolean} [combine] - if `true` or omitted, an optional value can be specified directly after the flag.
       * @return {Command} `this` command for chaining
       */
      combineFlagAndOptionalValue(combine = true) {
        this._combineFlagAndOptionalValue = !!combine;
        return this;
      }
      /**
       * Allow unknown options on the command line.
       *
       * @param {boolean} [allowUnknown] - if `true` or omitted, no error will be thrown for unknown options.
       * @return {Command} `this` command for chaining
       */
      allowUnknownOption(allowUnknown = true) {
        this._allowUnknownOption = !!allowUnknown;
        return this;
      }
      /**
       * Allow excess command-arguments on the command line. Pass false to make excess arguments an error.
       *
       * @param {boolean} [allowExcess] - if `true` or omitted, no error will be thrown for excess arguments.
       * @return {Command} `this` command for chaining
       */
      allowExcessArguments(allowExcess = true) {
        this._allowExcessArguments = !!allowExcess;
        return this;
      }
      /**
       * Enable positional options. Positional means global options are specified before subcommands which lets
       * subcommands reuse the same option names, and also enables subcommands to turn on passThroughOptions.
       * The default behaviour is non-positional and global options may appear anywhere on the command line.
       *
       * @param {boolean} [positional]
       * @return {Command} `this` command for chaining
       */
      enablePositionalOptions(positional = true) {
        this._enablePositionalOptions = !!positional;
        return this;
      }
      /**
       * Pass through options that come after command-arguments rather than treat them as command-options,
       * so actual command-options come before command-arguments. Turning this on for a subcommand requires
       * positional options to have been enabled on the program (parent commands).
       * The default behaviour is non-positional and options may appear before or after command-arguments.
       *
       * @param {boolean} [passThrough] for unknown options.
       * @return {Command} `this` command for chaining
       */
      passThroughOptions(passThrough = true) {
        this._passThroughOptions = !!passThrough;
        this._checkForBrokenPassThrough();
        return this;
      }
      /**
       * @private
       */
      _checkForBrokenPassThrough() {
        if (this.parent && this._passThroughOptions && !this.parent._enablePositionalOptions) {
          throw new Error(
            `passThroughOptions cannot be used for '${this._name}' without turning on enablePositionalOptions for parent command(s)`
          );
        }
      }
      /**
       * Whether to store option values as properties on command object,
       * or store separately (specify false). In both cases the option values can be accessed using .opts().
       *
       * @param {boolean} [storeAsProperties=true]
       * @return {Command} `this` command for chaining
       */
      storeOptionsAsProperties(storeAsProperties = true) {
        if (this.options.length) {
          throw new Error("call .storeOptionsAsProperties() before adding options");
        }
        if (Object.keys(this._optionValues).length) {
          throw new Error(
            "call .storeOptionsAsProperties() before setting option values"
          );
        }
        this._storeOptionsAsProperties = !!storeAsProperties;
        return this;
      }
      /**
       * Retrieve option value.
       *
       * @param {string} key
       * @return {object} value
       */
      getOptionValue(key) {
        if (this._storeOptionsAsProperties) {
          return this[key];
        }
        return this._optionValues[key];
      }
      /**
       * Store option value.
       *
       * @param {string} key
       * @param {object} value
       * @return {Command} `this` command for chaining
       */
      setOptionValue(key, value) {
        return this.setOptionValueWithSource(key, value, void 0);
      }
      /**
       * Store option value and where the value came from.
       *
       * @param {string} key
       * @param {object} value
       * @param {string} source - expected values are default/config/env/cli/implied
       * @return {Command} `this` command for chaining
       */
      setOptionValueWithSource(key, value, source) {
        if (this._storeOptionsAsProperties) {
          this[key] = value;
        } else {
          this._optionValues[key] = value;
        }
        this._optionValueSources[key] = source;
        return this;
      }
      /**
       * Get source of option value.
       * Expected values are default | config | env | cli | implied
       *
       * @param {string} key
       * @return {string}
       */
      getOptionValueSource(key) {
        return this._optionValueSources[key];
      }
      /**
       * Get source of option value. See also .optsWithGlobals().
       * Expected values are default | config | env | cli | implied
       *
       * @param {string} key
       * @return {string}
       */
      getOptionValueSourceWithGlobals(key) {
        let source;
        this._getCommandAndAncestors().forEach((cmd) => {
          if (cmd.getOptionValueSource(key) !== void 0) {
            source = cmd.getOptionValueSource(key);
          }
        });
        return source;
      }
      /**
       * Get user arguments from implied or explicit arguments.
       * Side-effects: set _scriptPath if args included script. Used for default program name, and subcommand searches.
       *
       * @private
       */
      _prepareUserArgs(argv, parseOptions2) {
        if (argv !== void 0 && !Array.isArray(argv)) {
          throw new Error("first parameter to parse must be array or undefined");
        }
        parseOptions2 = parseOptions2 || {};
        if (argv === void 0 && parseOptions2.from === void 0) {
          if (process2.versions?.electron) {
            parseOptions2.from = "electron";
          }
          const execArgv = process2.execArgv ?? [];
          if (execArgv.includes("-e") || execArgv.includes("--eval") || execArgv.includes("-p") || execArgv.includes("--print")) {
            parseOptions2.from = "eval";
          }
        }
        if (argv === void 0) {
          argv = process2.argv;
        }
        this.rawArgs = argv.slice();
        let userArgs;
        switch (parseOptions2.from) {
          case void 0:
          case "node":
            this._scriptPath = argv[1];
            userArgs = argv.slice(2);
            break;
          case "electron":
            if (process2.defaultApp) {
              this._scriptPath = argv[1];
              userArgs = argv.slice(2);
            } else {
              userArgs = argv.slice(1);
            }
            break;
          case "user":
            userArgs = argv.slice(0);
            break;
          case "eval":
            userArgs = argv.slice(1);
            break;
          default:
            throw new Error(
              `unexpected parse option { from: '${parseOptions2.from}' }`
            );
        }
        if (!this._name && this._scriptPath)
          this.nameFromFilename(this._scriptPath);
        this._name = this._name || "program";
        return userArgs;
      }
      /**
       * Parse `argv`, setting options and invoking commands when defined.
       *
       * Use parseAsync instead of parse if any of your action handlers are async.
       *
       * Call with no parameters to parse `process.argv`. Detects Electron and special node options like `node --eval`. Easy mode!
       *
       * Or call with an array of strings to parse, and optionally where the user arguments start by specifying where the arguments are `from`:
       * - `'node'`: default, `argv[0]` is the application and `argv[1]` is the script being run, with user arguments after that
       * - `'electron'`: `argv[0]` is the application and `argv[1]` varies depending on whether the electron application is packaged
       * - `'user'`: just user arguments
       *
       * @example
       * program.parse(); // parse process.argv and auto-detect electron and special node flags
       * program.parse(process.argv); // assume argv[0] is app and argv[1] is script
       * program.parse(my-args, { from: 'user' }); // just user supplied arguments, nothing special about argv[0]
       *
       * @param {string[]} [argv] - optional, defaults to process.argv
       * @param {object} [parseOptions] - optionally specify style of options with from: node/user/electron
       * @param {string} [parseOptions.from] - where the args are from: 'node', 'user', 'electron'
       * @return {Command} `this` command for chaining
       */
      parse(argv, parseOptions2) {
        this._prepareForParse();
        const userArgs = this._prepareUserArgs(argv, parseOptions2);
        this._parseCommand([], userArgs);
        return this;
      }
      /**
       * Parse `argv`, setting options and invoking commands when defined.
       *
       * Call with no parameters to parse `process.argv`. Detects Electron and special node options like `node --eval`. Easy mode!
       *
       * Or call with an array of strings to parse, and optionally where the user arguments start by specifying where the arguments are `from`:
       * - `'node'`: default, `argv[0]` is the application and `argv[1]` is the script being run, with user arguments after that
       * - `'electron'`: `argv[0]` is the application and `argv[1]` varies depending on whether the electron application is packaged
       * - `'user'`: just user arguments
       *
       * @example
       * await program.parseAsync(); // parse process.argv and auto-detect electron and special node flags
       * await program.parseAsync(process.argv); // assume argv[0] is app and argv[1] is script
       * await program.parseAsync(my-args, { from: 'user' }); // just user supplied arguments, nothing special about argv[0]
       *
       * @param {string[]} [argv]
       * @param {object} [parseOptions]
       * @param {string} parseOptions.from - where the args are from: 'node', 'user', 'electron'
       * @return {Promise}
       */
      async parseAsync(argv, parseOptions2) {
        this._prepareForParse();
        const userArgs = this._prepareUserArgs(argv, parseOptions2);
        await this._parseCommand([], userArgs);
        return this;
      }
      _prepareForParse() {
        if (this._savedState === null) {
          this.saveStateBeforeParse();
        } else {
          this.restoreStateBeforeParse();
        }
      }
      /**
       * Called the first time parse is called to save state and allow a restore before subsequent calls to parse.
       * Not usually called directly, but available for subclasses to save their custom state.
       *
       * This is called in a lazy way. Only commands used in parsing chain will have state saved.
       */
      saveStateBeforeParse() {
        this._savedState = {
          // name is stable if supplied by author, but may be unspecified for root command and deduced during parsing
          _name: this._name,
          // option values before parse have default values (including false for negated options)
          // shallow clones
          _optionValues: { ...this._optionValues },
          _optionValueSources: { ...this._optionValueSources }
        };
      }
      /**
       * Restore state before parse for calls after the first.
       * Not usually called directly, but available for subclasses to save their custom state.
       *
       * This is called in a lazy way. Only commands used in parsing chain will have state restored.
       */
      restoreStateBeforeParse() {
        if (this._storeOptionsAsProperties)
          throw new Error(`Can not call parse again when storeOptionsAsProperties is true.
- either make a new Command for each call to parse, or stop storing options as properties`);
        this._name = this._savedState._name;
        this._scriptPath = null;
        this.rawArgs = [];
        this._optionValues = { ...this._savedState._optionValues };
        this._optionValueSources = { ...this._savedState._optionValueSources };
        this.args = [];
        this.processedArgs = [];
      }
      /**
       * Throw if expected executable is missing. Add lots of help for author.
       *
       * @param {string} executableFile
       * @param {string} executableDir
       * @param {string} subcommandName
       */
      _checkForMissingExecutable(executableFile, executableDir, subcommandName) {
        if (fs9.existsSync(executableFile)) return;
        const executableDirMessage = executableDir ? `searched for local subcommand relative to directory '${executableDir}'` : "no directory for search for local subcommand, use .executableDir() to supply a custom directory";
        const executableMissing = `'${executableFile}' does not exist
 - if '${subcommandName}' is not meant to be an executable command, remove description parameter from '.command()' and use '.description()' instead
 - if the default executable name is not suitable, use the executableFile option to supply a custom name or path
 - ${executableDirMessage}`;
        throw new Error(executableMissing);
      }
      /**
       * Execute a sub-command executable.
       *
       * @private
       */
      _executeSubCommand(subcommand, args) {
        args = args.slice();
        let launchWithNode = false;
        const sourceExt = [".js", ".ts", ".tsx", ".mjs", ".cjs"];
        function findFile(baseDir, baseName) {
          const localBin = path6.resolve(baseDir, baseName);
          if (fs9.existsSync(localBin)) return localBin;
          if (sourceExt.includes(path6.extname(baseName))) return void 0;
          const foundExt = sourceExt.find(
            (ext) => fs9.existsSync(`${localBin}${ext}`)
          );
          if (foundExt) return `${localBin}${foundExt}`;
          return void 0;
        }
        this._checkForMissingMandatoryOptions();
        this._checkForConflictingOptions();
        let executableFile = subcommand._executableFile || `${this._name}-${subcommand._name}`;
        let executableDir = this._executableDir || "";
        if (this._scriptPath) {
          let resolvedScriptPath;
          try {
            resolvedScriptPath = fs9.realpathSync(this._scriptPath);
          } catch {
            resolvedScriptPath = this._scriptPath;
          }
          executableDir = path6.resolve(
            path6.dirname(resolvedScriptPath),
            executableDir
          );
        }
        if (executableDir) {
          let localFile = findFile(executableDir, executableFile);
          if (!localFile && !subcommand._executableFile && this._scriptPath) {
            const legacyName = path6.basename(
              this._scriptPath,
              path6.extname(this._scriptPath)
            );
            if (legacyName !== this._name) {
              localFile = findFile(
                executableDir,
                `${legacyName}-${subcommand._name}`
              );
            }
          }
          executableFile = localFile || executableFile;
        }
        launchWithNode = sourceExt.includes(path6.extname(executableFile));
        let proc;
        if (process2.platform !== "win32") {
          if (launchWithNode) {
            args.unshift(executableFile);
            args = incrementNodeInspectorPort(process2.execArgv).concat(args);
            proc = childProcess.spawn(process2.argv[0], args, { stdio: "inherit" });
          } else {
            proc = childProcess.spawn(executableFile, args, { stdio: "inherit" });
          }
        } else {
          this._checkForMissingExecutable(
            executableFile,
            executableDir,
            subcommand._name
          );
          args.unshift(executableFile);
          args = incrementNodeInspectorPort(process2.execArgv).concat(args);
          proc = childProcess.spawn(process2.execPath, args, { stdio: "inherit" });
        }
        if (!proc.killed) {
          const signals = ["SIGUSR1", "SIGUSR2", "SIGTERM", "SIGINT", "SIGHUP"];
          signals.forEach((signal) => {
            process2.on(signal, () => {
              if (proc.killed === false && proc.exitCode === null) {
                proc.kill(signal);
              }
            });
          });
        }
        const exitCallback = this._exitCallback;
        proc.on("close", (code) => {
          code = code ?? 1;
          if (!exitCallback) {
            process2.exit(code);
          } else {
            exitCallback(
              new CommanderError2(
                code,
                "commander.executeSubCommandAsync",
                "(close)"
              )
            );
          }
        });
        proc.on("error", (err) => {
          if (err.code === "ENOENT") {
            this._checkForMissingExecutable(
              executableFile,
              executableDir,
              subcommand._name
            );
          } else if (err.code === "EACCES") {
            throw new Error(`'${executableFile}' not executable`);
          }
          if (!exitCallback) {
            process2.exit(1);
          } else {
            const wrappedError = new CommanderError2(
              1,
              "commander.executeSubCommandAsync",
              "(error)"
            );
            wrappedError.nestedError = err;
            exitCallback(wrappedError);
          }
        });
        this.runningCommand = proc;
      }
      /**
       * @private
       */
      _dispatchSubcommand(commandName, operands, unknown) {
        const subCommand = this._findCommand(commandName);
        if (!subCommand) this.help({ error: true });
        subCommand._prepareForParse();
        let promiseChain;
        promiseChain = this._chainOrCallSubCommandHook(
          promiseChain,
          subCommand,
          "preSubcommand"
        );
        promiseChain = this._chainOrCall(promiseChain, () => {
          if (subCommand._executableHandler) {
            this._executeSubCommand(subCommand, operands.concat(unknown));
          } else {
            return subCommand._parseCommand(operands, unknown);
          }
        });
        return promiseChain;
      }
      /**
       * Invoke help directly if possible, or dispatch if necessary.
       * e.g. help foo
       *
       * @private
       */
      _dispatchHelpCommand(subcommandName) {
        if (!subcommandName) {
          this.help();
        }
        const subCommand = this._findCommand(subcommandName);
        if (subCommand && !subCommand._executableHandler) {
          subCommand.help();
        }
        return this._dispatchSubcommand(
          subcommandName,
          [],
          [this._getHelpOption()?.long ?? this._getHelpOption()?.short ?? "--help"]
        );
      }
      /**
       * Check this.args against expected this.registeredArguments.
       *
       * @private
       */
      _checkNumberOfArguments() {
        this.registeredArguments.forEach((arg, i) => {
          if (arg.required && this.args[i] == null) {
            this.missingArgument(arg.name());
          }
        });
        if (this.registeredArguments.length > 0 && this.registeredArguments[this.registeredArguments.length - 1].variadic) {
          return;
        }
        if (this.args.length > this.registeredArguments.length) {
          this._excessArguments(this.args);
        }
      }
      /**
       * Process this.args using this.registeredArguments and save as this.processedArgs!
       *
       * @private
       */
      _processArguments() {
        const myParseArg = (argument, value, previous) => {
          let parsedValue = value;
          if (value !== null && argument.parseArg) {
            const invalidValueMessage = `error: command-argument value '${value}' is invalid for argument '${argument.name()}'.`;
            parsedValue = this._callParseArg(
              argument,
              value,
              previous,
              invalidValueMessage
            );
          }
          return parsedValue;
        };
        this._checkNumberOfArguments();
        const processedArgs = [];
        this.registeredArguments.forEach((declaredArg, index) => {
          let value = declaredArg.defaultValue;
          if (declaredArg.variadic) {
            if (index < this.args.length) {
              value = this.args.slice(index);
              if (declaredArg.parseArg) {
                value = value.reduce((processed, v) => {
                  return myParseArg(declaredArg, v, processed);
                }, declaredArg.defaultValue);
              }
            } else if (value === void 0) {
              value = [];
            }
          } else if (index < this.args.length) {
            value = this.args[index];
            if (declaredArg.parseArg) {
              value = myParseArg(declaredArg, value, declaredArg.defaultValue);
            }
          }
          processedArgs[index] = value;
        });
        this.processedArgs = processedArgs;
      }
      /**
       * Once we have a promise we chain, but call synchronously until then.
       *
       * @param {(Promise|undefined)} promise
       * @param {Function} fn
       * @return {(Promise|undefined)}
       * @private
       */
      _chainOrCall(promise, fn) {
        if (promise?.then && typeof promise.then === "function") {
          return promise.then(() => fn());
        }
        return fn();
      }
      /**
       *
       * @param {(Promise|undefined)} promise
       * @param {string} event
       * @return {(Promise|undefined)}
       * @private
       */
      _chainOrCallHooks(promise, event) {
        let result = promise;
        const hooks = [];
        this._getCommandAndAncestors().reverse().filter((cmd) => cmd._lifeCycleHooks[event] !== void 0).forEach((hookedCommand) => {
          hookedCommand._lifeCycleHooks[event].forEach((callback) => {
            hooks.push({ hookedCommand, callback });
          });
        });
        if (event === "postAction") {
          hooks.reverse();
        }
        hooks.forEach((hookDetail) => {
          result = this._chainOrCall(result, () => {
            return hookDetail.callback(hookDetail.hookedCommand, this);
          });
        });
        return result;
      }
      /**
       *
       * @param {(Promise|undefined)} promise
       * @param {Command} subCommand
       * @param {string} event
       * @return {(Promise|undefined)}
       * @private
       */
      _chainOrCallSubCommandHook(promise, subCommand, event) {
        let result = promise;
        if (this._lifeCycleHooks[event] !== void 0) {
          this._lifeCycleHooks[event].forEach((hook) => {
            result = this._chainOrCall(result, () => {
              return hook(this, subCommand);
            });
          });
        }
        return result;
      }
      /**
       * Process arguments in context of this command.
       * Returns action result, in case it is a promise.
       *
       * @private
       */
      _parseCommand(operands, unknown) {
        const parsed = this.parseOptions(unknown);
        this._parseOptionsEnv();
        this._parseOptionsImplied();
        operands = operands.concat(parsed.operands);
        unknown = parsed.unknown;
        this.args = operands.concat(unknown);
        if (operands && this._findCommand(operands[0])) {
          return this._dispatchSubcommand(operands[0], operands.slice(1), unknown);
        }
        if (this._getHelpCommand() && operands[0] === this._getHelpCommand().name()) {
          return this._dispatchHelpCommand(operands[1]);
        }
        if (this._defaultCommandName) {
          this._outputHelpIfRequested(unknown);
          return this._dispatchSubcommand(
            this._defaultCommandName,
            operands,
            unknown
          );
        }
        if (this.commands.length && this.args.length === 0 && !this._actionHandler && !this._defaultCommandName) {
          this.help({ error: true });
        }
        this._outputHelpIfRequested(parsed.unknown);
        this._checkForMissingMandatoryOptions();
        this._checkForConflictingOptions();
        const checkForUnknownOptions = () => {
          if (parsed.unknown.length > 0) {
            this.unknownOption(parsed.unknown[0]);
          }
        };
        const commandEvent = `command:${this.name()}`;
        if (this._actionHandler) {
          checkForUnknownOptions();
          this._processArguments();
          let promiseChain;
          promiseChain = this._chainOrCallHooks(promiseChain, "preAction");
          promiseChain = this._chainOrCall(
            promiseChain,
            () => this._actionHandler(this.processedArgs)
          );
          if (this.parent) {
            promiseChain = this._chainOrCall(promiseChain, () => {
              this.parent.emit(commandEvent, operands, unknown);
            });
          }
          promiseChain = this._chainOrCallHooks(promiseChain, "postAction");
          return promiseChain;
        }
        if (this.parent?.listenerCount(commandEvent)) {
          checkForUnknownOptions();
          this._processArguments();
          this.parent.emit(commandEvent, operands, unknown);
        } else if (operands.length) {
          if (this._findCommand("*")) {
            return this._dispatchSubcommand("*", operands, unknown);
          }
          if (this.listenerCount("command:*")) {
            this.emit("command:*", operands, unknown);
          } else if (this.commands.length) {
            this.unknownCommand();
          } else {
            checkForUnknownOptions();
            this._processArguments();
          }
        } else if (this.commands.length) {
          checkForUnknownOptions();
          this.help({ error: true });
        } else {
          checkForUnknownOptions();
          this._processArguments();
        }
      }
      /**
       * Find matching command.
       *
       * @private
       * @return {Command | undefined}
       */
      _findCommand(name) {
        if (!name) return void 0;
        return this.commands.find(
          (cmd) => cmd._name === name || cmd._aliases.includes(name)
        );
      }
      /**
       * Return an option matching `arg` if any.
       *
       * @param {string} arg
       * @return {Option}
       * @package
       */
      _findOption(arg) {
        return this.options.find((option) => option.is(arg));
      }
      /**
       * Display an error message if a mandatory option does not have a value.
       * Called after checking for help flags in leaf subcommand.
       *
       * @private
       */
      _checkForMissingMandatoryOptions() {
        this._getCommandAndAncestors().forEach((cmd) => {
          cmd.options.forEach((anOption) => {
            if (anOption.mandatory && cmd.getOptionValue(anOption.attributeName()) === void 0) {
              cmd.missingMandatoryOptionValue(anOption);
            }
          });
        });
      }
      /**
       * Display an error message if conflicting options are used together in this.
       *
       * @private
       */
      _checkForConflictingLocalOptions() {
        const definedNonDefaultOptions = this.options.filter((option) => {
          const optionKey = option.attributeName();
          if (this.getOptionValue(optionKey) === void 0) {
            return false;
          }
          return this.getOptionValueSource(optionKey) !== "default";
        });
        const optionsWithConflicting = definedNonDefaultOptions.filter(
          (option) => option.conflictsWith.length > 0
        );
        optionsWithConflicting.forEach((option) => {
          const conflictingAndDefined = definedNonDefaultOptions.find(
            (defined) => option.conflictsWith.includes(defined.attributeName())
          );
          if (conflictingAndDefined) {
            this._conflictingOption(option, conflictingAndDefined);
          }
        });
      }
      /**
       * Display an error message if conflicting options are used together.
       * Called after checking for help flags in leaf subcommand.
       *
       * @private
       */
      _checkForConflictingOptions() {
        this._getCommandAndAncestors().forEach((cmd) => {
          cmd._checkForConflictingLocalOptions();
        });
      }
      /**
       * Parse options from `argv` removing known options,
       * and return argv split into operands and unknown arguments.
       *
       * Side effects: modifies command by storing options. Does not reset state if called again.
       *
       * Examples:
       *
       *     argv => operands, unknown
       *     --known kkk op => [op], []
       *     op --known kkk => [op], []
       *     sub --unknown uuu op => [sub], [--unknown uuu op]
       *     sub -- --unknown uuu op => [sub --unknown uuu op], []
       *
       * @param {string[]} args
       * @return {{operands: string[], unknown: string[]}}
       */
      parseOptions(args) {
        const operands = [];
        const unknown = [];
        let dest = operands;
        function maybeOption(arg) {
          return arg.length > 1 && arg[0] === "-";
        }
        const negativeNumberArg = (arg) => {
          if (!/^-(\d+|\d*\.\d+)(e[+-]?\d+)?$/.test(arg)) return false;
          return !this._getCommandAndAncestors().some(
            (cmd) => cmd.options.map((opt) => opt.short).some((short) => /^-\d$/.test(short))
          );
        };
        let activeVariadicOption = null;
        let activeGroup = null;
        let i = 0;
        while (i < args.length || activeGroup) {
          const arg = activeGroup ?? args[i++];
          activeGroup = null;
          if (arg === "--") {
            if (dest === unknown) dest.push(arg);
            dest.push(...args.slice(i));
            break;
          }
          if (activeVariadicOption && (!maybeOption(arg) || negativeNumberArg(arg))) {
            this.emit(`option:${activeVariadicOption.name()}`, arg);
            continue;
          }
          activeVariadicOption = null;
          if (maybeOption(arg)) {
            const option = this._findOption(arg);
            if (option) {
              if (option.required) {
                const value = args[i++];
                if (value === void 0) this.optionMissingArgument(option);
                this.emit(`option:${option.name()}`, value);
              } else if (option.optional) {
                let value = null;
                if (i < args.length && (!maybeOption(args[i]) || negativeNumberArg(args[i]))) {
                  value = args[i++];
                }
                this.emit(`option:${option.name()}`, value);
              } else {
                this.emit(`option:${option.name()}`);
              }
              activeVariadicOption = option.variadic ? option : null;
              continue;
            }
          }
          if (arg.length > 2 && arg[0] === "-" && arg[1] !== "-") {
            const option = this._findOption(`-${arg[1]}`);
            if (option) {
              if (option.required || option.optional && this._combineFlagAndOptionalValue) {
                this.emit(`option:${option.name()}`, arg.slice(2));
              } else {
                this.emit(`option:${option.name()}`);
                activeGroup = `-${arg.slice(2)}`;
              }
              continue;
            }
          }
          if (/^--[^=]+=/.test(arg)) {
            const index = arg.indexOf("=");
            const option = this._findOption(arg.slice(0, index));
            if (option && (option.required || option.optional)) {
              this.emit(`option:${option.name()}`, arg.slice(index + 1));
              continue;
            }
          }
          if (dest === operands && maybeOption(arg) && !(this.commands.length === 0 && negativeNumberArg(arg))) {
            dest = unknown;
          }
          if ((this._enablePositionalOptions || this._passThroughOptions) && operands.length === 0 && unknown.length === 0) {
            if (this._findCommand(arg)) {
              operands.push(arg);
              unknown.push(...args.slice(i));
              break;
            } else if (this._getHelpCommand() && arg === this._getHelpCommand().name()) {
              operands.push(arg, ...args.slice(i));
              break;
            } else if (this._defaultCommandName) {
              unknown.push(arg, ...args.slice(i));
              break;
            }
          }
          if (this._passThroughOptions) {
            dest.push(arg, ...args.slice(i));
            break;
          }
          dest.push(arg);
        }
        return { operands, unknown };
      }
      /**
       * Return an object containing local option values as key-value pairs.
       *
       * @return {object}
       */
      opts() {
        if (this._storeOptionsAsProperties) {
          const result = {};
          const len = this.options.length;
          for (let i = 0; i < len; i++) {
            const key = this.options[i].attributeName();
            result[key] = key === this._versionOptionName ? this._version : this[key];
          }
          return result;
        }
        return this._optionValues;
      }
      /**
       * Return an object containing merged local and global option values as key-value pairs.
       *
       * @return {object}
       */
      optsWithGlobals() {
        return this._getCommandAndAncestors().reduce(
          (combinedOptions, cmd) => Object.assign(combinedOptions, cmd.opts()),
          {}
        );
      }
      /**
       * Display error message and exit (or call exitOverride).
       *
       * @param {string} message
       * @param {object} [errorOptions]
       * @param {string} [errorOptions.code] - an id string representing the error
       * @param {number} [errorOptions.exitCode] - used with process.exit
       */
      error(message, errorOptions) {
        this._outputConfiguration.outputError(
          `${message}
`,
          this._outputConfiguration.writeErr
        );
        if (typeof this._showHelpAfterError === "string") {
          this._outputConfiguration.writeErr(`${this._showHelpAfterError}
`);
        } else if (this._showHelpAfterError) {
          this._outputConfiguration.writeErr("\n");
          this.outputHelp({ error: true });
        }
        const config = errorOptions || {};
        const exitCode = config.exitCode || 1;
        const code = config.code || "commander.error";
        this._exit(exitCode, code, message);
      }
      /**
       * Apply any option related environment variables, if option does
       * not have a value from cli or client code.
       *
       * @private
       */
      _parseOptionsEnv() {
        this.options.forEach((option) => {
          if (option.envVar && option.envVar in process2.env) {
            const optionKey = option.attributeName();
            if (this.getOptionValue(optionKey) === void 0 || ["default", "config", "env"].includes(
              this.getOptionValueSource(optionKey)
            )) {
              if (option.required || option.optional) {
                this.emit(`optionEnv:${option.name()}`, process2.env[option.envVar]);
              } else {
                this.emit(`optionEnv:${option.name()}`);
              }
            }
          }
        });
      }
      /**
       * Apply any implied option values, if option is undefined or default value.
       *
       * @private
       */
      _parseOptionsImplied() {
        const dualHelper = new DualOptions(this.options);
        const hasCustomOptionValue = (optionKey) => {
          return this.getOptionValue(optionKey) !== void 0 && !["default", "implied"].includes(this.getOptionValueSource(optionKey));
        };
        this.options.filter(
          (option) => option.implied !== void 0 && hasCustomOptionValue(option.attributeName()) && dualHelper.valueFromOption(
            this.getOptionValue(option.attributeName()),
            option
          )
        ).forEach((option) => {
          Object.keys(option.implied).filter((impliedKey) => !hasCustomOptionValue(impliedKey)).forEach((impliedKey) => {
            this.setOptionValueWithSource(
              impliedKey,
              option.implied[impliedKey],
              "implied"
            );
          });
        });
      }
      /**
       * Argument `name` is missing.
       *
       * @param {string} name
       * @private
       */
      missingArgument(name) {
        const message = `error: missing required argument '${name}'`;
        this.error(message, { code: "commander.missingArgument" });
      }
      /**
       * `Option` is missing an argument.
       *
       * @param {Option} option
       * @private
       */
      optionMissingArgument(option) {
        const message = `error: option '${option.flags}' argument missing`;
        this.error(message, { code: "commander.optionMissingArgument" });
      }
      /**
       * `Option` does not have a value, and is a mandatory option.
       *
       * @param {Option} option
       * @private
       */
      missingMandatoryOptionValue(option) {
        const message = `error: required option '${option.flags}' not specified`;
        this.error(message, { code: "commander.missingMandatoryOptionValue" });
      }
      /**
       * `Option` conflicts with another option.
       *
       * @param {Option} option
       * @param {Option} conflictingOption
       * @private
       */
      _conflictingOption(option, conflictingOption) {
        const findBestOptionFromValue = (option2) => {
          const optionKey = option2.attributeName();
          const optionValue = this.getOptionValue(optionKey);
          const negativeOption = this.options.find(
            (target) => target.negate && optionKey === target.attributeName()
          );
          const positiveOption = this.options.find(
            (target) => !target.negate && optionKey === target.attributeName()
          );
          if (negativeOption && (negativeOption.presetArg === void 0 && optionValue === false || negativeOption.presetArg !== void 0 && optionValue === negativeOption.presetArg)) {
            return negativeOption;
          }
          return positiveOption || option2;
        };
        const getErrorMessage = (option2) => {
          const bestOption = findBestOptionFromValue(option2);
          const optionKey = bestOption.attributeName();
          const source = this.getOptionValueSource(optionKey);
          if (source === "env") {
            return `environment variable '${bestOption.envVar}'`;
          }
          return `option '${bestOption.flags}'`;
        };
        const message = `error: ${getErrorMessage(option)} cannot be used with ${getErrorMessage(conflictingOption)}`;
        this.error(message, { code: "commander.conflictingOption" });
      }
      /**
       * Unknown option `flag`.
       *
       * @param {string} flag
       * @private
       */
      unknownOption(flag) {
        if (this._allowUnknownOption) return;
        let suggestion = "";
        if (flag.startsWith("--") && this._showSuggestionAfterError) {
          let candidateFlags = [];
          let command = this;
          do {
            const moreFlags = command.createHelp().visibleOptions(command).filter((option) => option.long).map((option) => option.long);
            candidateFlags = candidateFlags.concat(moreFlags);
            command = command.parent;
          } while (command && !command._enablePositionalOptions);
          suggestion = suggestSimilar(flag, candidateFlags);
        }
        const message = `error: unknown option '${flag}'${suggestion}`;
        this.error(message, { code: "commander.unknownOption" });
      }
      /**
       * Excess arguments, more than expected.
       *
       * @param {string[]} receivedArgs
       * @private
       */
      _excessArguments(receivedArgs) {
        if (this._allowExcessArguments) return;
        const expected = this.registeredArguments.length;
        const s = expected === 1 ? "" : "s";
        const forSubcommand = this.parent ? ` for '${this.name()}'` : "";
        const message = `error: too many arguments${forSubcommand}. Expected ${expected} argument${s} but got ${receivedArgs.length}.`;
        this.error(message, { code: "commander.excessArguments" });
      }
      /**
       * Unknown command.
       *
       * @private
       */
      unknownCommand() {
        const unknownName = this.args[0];
        let suggestion = "";
        if (this._showSuggestionAfterError) {
          const candidateNames = [];
          this.createHelp().visibleCommands(this).forEach((command) => {
            candidateNames.push(command.name());
            if (command.alias()) candidateNames.push(command.alias());
          });
          suggestion = suggestSimilar(unknownName, candidateNames);
        }
        const message = `error: unknown command '${unknownName}'${suggestion}`;
        this.error(message, { code: "commander.unknownCommand" });
      }
      /**
       * Get or set the program version.
       *
       * This method auto-registers the "-V, --version" option which will print the version number.
       *
       * You can optionally supply the flags and description to override the defaults.
       *
       * @param {string} [str]
       * @param {string} [flags]
       * @param {string} [description]
       * @return {(this | string | undefined)} `this` command for chaining, or version string if no arguments
       */
      version(str, flags, description) {
        if (str === void 0) return this._version;
        this._version = str;
        flags = flags || "-V, --version";
        description = description || "output the version number";
        const versionOption = this.createOption(flags, description);
        this._versionOptionName = versionOption.attributeName();
        this._registerOption(versionOption);
        this.on("option:" + versionOption.name(), () => {
          this._outputConfiguration.writeOut(`${str}
`);
          this._exit(0, "commander.version", str);
        });
        return this;
      }
      /**
       * Set the description.
       *
       * @param {string} [str]
       * @param {object} [argsDescription]
       * @return {(string|Command)}
       */
      description(str, argsDescription) {
        if (str === void 0 && argsDescription === void 0)
          return this._description;
        this._description = str;
        if (argsDescription) {
          this._argsDescription = argsDescription;
        }
        return this;
      }
      /**
       * Set the summary. Used when listed as subcommand of parent.
       *
       * @param {string} [str]
       * @return {(string|Command)}
       */
      summary(str) {
        if (str === void 0) return this._summary;
        this._summary = str;
        return this;
      }
      /**
       * Set an alias for the command.
       *
       * You may call more than once to add multiple aliases. Only the first alias is shown in the auto-generated help.
       *
       * @param {string} [alias]
       * @return {(string|Command)}
       */
      alias(alias) {
        if (alias === void 0) return this._aliases[0];
        let command = this;
        if (this.commands.length !== 0 && this.commands[this.commands.length - 1]._executableHandler) {
          command = this.commands[this.commands.length - 1];
        }
        if (alias === command._name)
          throw new Error("Command alias can't be the same as its name");
        const matchingCommand = this.parent?._findCommand(alias);
        if (matchingCommand) {
          const existingCmd = [matchingCommand.name()].concat(matchingCommand.aliases()).join("|");
          throw new Error(
            `cannot add alias '${alias}' to command '${this.name()}' as already have command '${existingCmd}'`
          );
        }
        command._aliases.push(alias);
        return this;
      }
      /**
       * Set aliases for the command.
       *
       * Only the first alias is shown in the auto-generated help.
       *
       * @param {string[]} [aliases]
       * @return {(string[]|Command)}
       */
      aliases(aliases) {
        if (aliases === void 0) return this._aliases;
        aliases.forEach((alias) => this.alias(alias));
        return this;
      }
      /**
       * Set / get the command usage `str`.
       *
       * @param {string} [str]
       * @return {(string|Command)}
       */
      usage(str) {
        if (str === void 0) {
          if (this._usage) return this._usage;
          const args = this.registeredArguments.map((arg) => {
            return humanReadableArgName(arg);
          });
          return [].concat(
            this.options.length || this._helpOption !== null ? "[options]" : [],
            this.commands.length ? "[command]" : [],
            this.registeredArguments.length ? args : []
          ).join(" ");
        }
        this._usage = str;
        return this;
      }
      /**
       * Get or set the name of the command.
       *
       * @param {string} [str]
       * @return {(string|Command)}
       */
      name(str) {
        if (str === void 0) return this._name;
        this._name = str;
        return this;
      }
      /**
       * Set/get the help group heading for this subcommand in parent command's help.
       *
       * @param {string} [heading]
       * @return {Command | string}
       */
      helpGroup(heading) {
        if (heading === void 0) return this._helpGroupHeading ?? "";
        this._helpGroupHeading = heading;
        return this;
      }
      /**
       * Set/get the default help group heading for subcommands added to this command.
       * (This does not override a group set directly on the subcommand using .helpGroup().)
       *
       * @example
       * program.commandsGroup('Development Commands:);
       * program.command('watch')...
       * program.command('lint')...
       * ...
       *
       * @param {string} [heading]
       * @returns {Command | string}
       */
      commandsGroup(heading) {
        if (heading === void 0) return this._defaultCommandGroup ?? "";
        this._defaultCommandGroup = heading;
        return this;
      }
      /**
       * Set/get the default help group heading for options added to this command.
       * (This does not override a group set directly on the option using .helpGroup().)
       *
       * @example
       * program
       *   .optionsGroup('Development Options:')
       *   .option('-d, --debug', 'output extra debugging')
       *   .option('-p, --profile', 'output profiling information')
       *
       * @param {string} [heading]
       * @returns {Command | string}
       */
      optionsGroup(heading) {
        if (heading === void 0) return this._defaultOptionGroup ?? "";
        this._defaultOptionGroup = heading;
        return this;
      }
      /**
       * @param {Option} option
       * @private
       */
      _initOptionGroup(option) {
        if (this._defaultOptionGroup && !option.helpGroupHeading)
          option.helpGroup(this._defaultOptionGroup);
      }
      /**
       * @param {Command} cmd
       * @private
       */
      _initCommandGroup(cmd) {
        if (this._defaultCommandGroup && !cmd.helpGroup())
          cmd.helpGroup(this._defaultCommandGroup);
      }
      /**
       * Set the name of the command from script filename, such as process.argv[1],
       * or require.main.filename, or __filename.
       *
       * (Used internally and public although not documented in README.)
       *
       * @example
       * program.nameFromFilename(require.main.filename);
       *
       * @param {string} filename
       * @return {Command}
       */
      nameFromFilename(filename) {
        this._name = path6.basename(filename, path6.extname(filename));
        return this;
      }
      /**
       * Get or set the directory for searching for executable subcommands of this command.
       *
       * @example
       * program.executableDir(__dirname);
       * // or
       * program.executableDir('subcommands');
       *
       * @param {string} [path]
       * @return {(string|null|Command)}
       */
      executableDir(path7) {
        if (path7 === void 0) return this._executableDir;
        this._executableDir = path7;
        return this;
      }
      /**
       * Return program help documentation.
       *
       * @param {{ error: boolean }} [contextOptions] - pass {error:true} to wrap for stderr instead of stdout
       * @return {string}
       */
      helpInformation(contextOptions) {
        const helper = this.createHelp();
        const context = this._getOutputContext(contextOptions);
        helper.prepareContext({
          error: context.error,
          helpWidth: context.helpWidth,
          outputHasColors: context.hasColors
        });
        const text = helper.formatHelp(this, helper);
        if (context.hasColors) return text;
        return this._outputConfiguration.stripColor(text);
      }
      /**
       * @typedef HelpContext
       * @type {object}
       * @property {boolean} error
       * @property {number} helpWidth
       * @property {boolean} hasColors
       * @property {function} write - includes stripColor if needed
       *
       * @returns {HelpContext}
       * @private
       */
      _getOutputContext(contextOptions) {
        contextOptions = contextOptions || {};
        const error = !!contextOptions.error;
        let baseWrite;
        let hasColors;
        let helpWidth;
        if (error) {
          baseWrite = (str) => this._outputConfiguration.writeErr(str);
          hasColors = this._outputConfiguration.getErrHasColors();
          helpWidth = this._outputConfiguration.getErrHelpWidth();
        } else {
          baseWrite = (str) => this._outputConfiguration.writeOut(str);
          hasColors = this._outputConfiguration.getOutHasColors();
          helpWidth = this._outputConfiguration.getOutHelpWidth();
        }
        const write = (str) => {
          if (!hasColors) str = this._outputConfiguration.stripColor(str);
          return baseWrite(str);
        };
        return { error, write, hasColors, helpWidth };
      }
      /**
       * Output help information for this command.
       *
       * Outputs built-in help, and custom text added using `.addHelpText()`.
       *
       * @param {{ error: boolean } | Function} [contextOptions] - pass {error:true} to write to stderr instead of stdout
       */
      outputHelp(contextOptions) {
        let deprecatedCallback;
        if (typeof contextOptions === "function") {
          deprecatedCallback = contextOptions;
          contextOptions = void 0;
        }
        const outputContext = this._getOutputContext(contextOptions);
        const eventContext = {
          error: outputContext.error,
          write: outputContext.write,
          command: this
        };
        this._getCommandAndAncestors().reverse().forEach((command) => command.emit("beforeAllHelp", eventContext));
        this.emit("beforeHelp", eventContext);
        let helpInformation = this.helpInformation({ error: outputContext.error });
        if (deprecatedCallback) {
          helpInformation = deprecatedCallback(helpInformation);
          if (typeof helpInformation !== "string" && !Buffer.isBuffer(helpInformation)) {
            throw new Error("outputHelp callback must return a string or a Buffer");
          }
        }
        outputContext.write(helpInformation);
        if (this._getHelpOption()?.long) {
          this.emit(this._getHelpOption().long);
        }
        this.emit("afterHelp", eventContext);
        this._getCommandAndAncestors().forEach(
          (command) => command.emit("afterAllHelp", eventContext)
        );
      }
      /**
       * You can pass in flags and a description to customise the built-in help option.
       * Pass in false to disable the built-in help option.
       *
       * @example
       * program.helpOption('-?, --help' 'show help'); // customise
       * program.helpOption(false); // disable
       *
       * @param {(string | boolean)} flags
       * @param {string} [description]
       * @return {Command} `this` command for chaining
       */
      helpOption(flags, description) {
        if (typeof flags === "boolean") {
          if (flags) {
            if (this._helpOption === null) this._helpOption = void 0;
            if (this._defaultOptionGroup) {
              this._initOptionGroup(this._getHelpOption());
            }
          } else {
            this._helpOption = null;
          }
          return this;
        }
        this._helpOption = this.createOption(
          flags ?? "-h, --help",
          description ?? "display help for command"
        );
        if (flags || description) this._initOptionGroup(this._helpOption);
        return this;
      }
      /**
       * Lazy create help option.
       * Returns null if has been disabled with .helpOption(false).
       *
       * @returns {(Option | null)} the help option
       * @package
       */
      _getHelpOption() {
        if (this._helpOption === void 0) {
          this.helpOption(void 0, void 0);
        }
        return this._helpOption;
      }
      /**
       * Supply your own option to use for the built-in help option.
       * This is an alternative to using helpOption() to customise the flags and description etc.
       *
       * @param {Option} option
       * @return {Command} `this` command for chaining
       */
      addHelpOption(option) {
        this._helpOption = option;
        this._initOptionGroup(option);
        return this;
      }
      /**
       * Output help information and exit.
       *
       * Outputs built-in help, and custom text added using `.addHelpText()`.
       *
       * @param {{ error: boolean }} [contextOptions] - pass {error:true} to write to stderr instead of stdout
       */
      help(contextOptions) {
        this.outputHelp(contextOptions);
        let exitCode = Number(process2.exitCode ?? 0);
        if (exitCode === 0 && contextOptions && typeof contextOptions !== "function" && contextOptions.error) {
          exitCode = 1;
        }
        this._exit(exitCode, "commander.help", "(outputHelp)");
      }
      /**
       * // Do a little typing to coordinate emit and listener for the help text events.
       * @typedef HelpTextEventContext
       * @type {object}
       * @property {boolean} error
       * @property {Command} command
       * @property {function} write
       */
      /**
       * Add additional text to be displayed with the built-in help.
       *
       * Position is 'before' or 'after' to affect just this command,
       * and 'beforeAll' or 'afterAll' to affect this command and all its subcommands.
       *
       * @param {string} position - before or after built-in help
       * @param {(string | Function)} text - string to add, or a function returning a string
       * @return {Command} `this` command for chaining
       */
      addHelpText(position, text) {
        const allowedValues = ["beforeAll", "before", "after", "afterAll"];
        if (!allowedValues.includes(position)) {
          throw new Error(`Unexpected value for position to addHelpText.
Expecting one of '${allowedValues.join("', '")}'`);
        }
        const helpEvent = `${position}Help`;
        this.on(helpEvent, (context) => {
          let helpStr;
          if (typeof text === "function") {
            helpStr = text({ error: context.error, command: context.command });
          } else {
            helpStr = text;
          }
          if (helpStr) {
            context.write(`${helpStr}
`);
          }
        });
        return this;
      }
      /**
       * Output help information if help flags specified
       *
       * @param {Array} args - array of options to search for help flags
       * @private
       */
      _outputHelpIfRequested(args) {
        const helpOption = this._getHelpOption();
        const helpRequested = helpOption && args.find((arg) => helpOption.is(arg));
        if (helpRequested) {
          this.outputHelp();
          this._exit(0, "commander.helpDisplayed", "(outputHelp)");
        }
      }
    };
    function incrementNodeInspectorPort(args) {
      return args.map((arg) => {
        if (!arg.startsWith("--inspect")) {
          return arg;
        }
        let debugOption;
        let debugHost = "127.0.0.1";
        let debugPort = "9229";
        let match;
        if ((match = arg.match(/^(--inspect(-brk)?)$/)) !== null) {
          debugOption = match[1];
        } else if ((match = arg.match(/^(--inspect(-brk|-port)?)=([^:]+)$/)) !== null) {
          debugOption = match[1];
          if (/^\d+$/.test(match[3])) {
            debugPort = match[3];
          } else {
            debugHost = match[3];
          }
        } else if ((match = arg.match(/^(--inspect(-brk|-port)?)=([^:]+):(\d+)$/)) !== null) {
          debugOption = match[1];
          debugHost = match[3];
          debugPort = match[4];
        }
        if (debugOption && debugPort !== "0") {
          return `${debugOption}=${debugHost}:${parseInt(debugPort) + 1}`;
        }
        return arg;
      });
    }
    function useColor() {
      if (process2.env.NO_COLOR || process2.env.FORCE_COLOR === "0" || process2.env.FORCE_COLOR === "false")
        return false;
      if (process2.env.FORCE_COLOR || process2.env.CLICOLOR_FORCE !== void 0)
        return true;
      return void 0;
    }
    exports2.Command = Command2;
    exports2.useColor = useColor;
  }
});

// node_modules/commander/index.js
var require_commander = __commonJS({
  "node_modules/commander/index.js"(exports2) {
    var { Argument: Argument2 } = require_argument();
    var { Command: Command2 } = require_command();
    var { CommanderError: CommanderError2, InvalidArgumentError: InvalidArgumentError2 } = require_error();
    var { Help: Help2 } = require_help();
    var { Option: Option2 } = require_option();
    exports2.program = new Command2();
    exports2.createCommand = (name) => new Command2(name);
    exports2.createOption = (flags, description) => new Option2(flags, description);
    exports2.createArgument = (name, description) => new Argument2(name, description);
    exports2.Command = Command2;
    exports2.Option = Option2;
    exports2.Argument = Argument2;
    exports2.Help = Help2;
    exports2.CommanderError = CommanderError2;
    exports2.InvalidArgumentError = InvalidArgumentError2;
    exports2.InvalidOptionArgumentError = InvalidArgumentError2;
  }
});

// node_modules/commander/esm.mjs
var import_index = __toESM(require_commander(), 1);
var {
  program,
  createCommand,
  createArgument,
  createOption,
  CommanderError,
  InvalidArgumentError,
  InvalidOptionArgumentError,
  // deprecated old name
  Command,
  Argument,
  Option,
  Help
} = import_index.default;

// src/maestro-p/index.ts
var import_node_crypto = require("node:crypto");
var fs8 = __toESM(require("node:fs"));
var os3 = __toESM(require("os"));
var path5 = __toESM(require("path"));

// src/maestro-p/api-error-row.ts
var TERMINAL_API_ERROR_TAGS = /* @__PURE__ */ new Set([
  "model_not_found",
  "authentication_failed",
  "billing_error",
  "invalid_request"
]);
function isApiErrorRow(e) {
  if (e.type !== "assistant") return false;
  return e.isApiErrorMessage === true || e.is_api_error_message === true;
}
function isRateLimitErrorRow(entry) {
  if (!entry || typeof entry !== "object") return false;
  const e = entry;
  return e.error === "rate_limit" && isApiErrorRow(e);
}
function terminalApiErrorTag(entry) {
  if (!entry || typeof entry !== "object") return null;
  const e = entry;
  if (typeof e.error !== "string" || !TERMINAL_API_ERROR_TAGS.has(e.error)) return null;
  return isApiErrorRow(e) ? e.error : null;
}

// src/maestro-p/args.ts
var import_fs = __toESM(require("fs"));
var DEFAULT_MAX_WAIT_SECONDS = 300;
var DEFAULT_FIRST_BYTE_TIMEOUT_SECONDS = 240;
var DEFAULT_READY_TIMEOUT_SECONDS = 30;
var PROMPT_VALUE_FLAGS = /* @__PURE__ */ new Set(["-p", "--print", "--prompt"]);
var CONSUMED_BOOLEAN_FLAGS = /* @__PURE__ */ new Set(["-h", "--help", "-v", "--version"]);
var STRIPPED_VALUE_FLAGS = /* @__PURE__ */ new Set(["--output-format"]);
var STRIPPED_BOOLEAN_FLAGS = /* @__PURE__ */ new Set(["--verbose"]);
function isFlagToken(token) {
  return token === "--" || /^--[A-Za-z][A-Za-z0-9-]*(=|$)/.test(token);
}
var KNOWN_CLAUDE_BOOLEAN_LONG_FLAGS = /* @__PURE__ */ new Set([
  "--continue",
  "--debug",
  "--ide",
  "--strict-mcp-config",
  "--dangerously-skip-permissions"
]);
function sleepSync(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}
function defaultReadStdin() {
  const CHUNK = 65536;
  const buf = Buffer.alloc(CHUNK);
  const out = [];
  for (; ; ) {
    let bytesRead;
    try {
      bytesRead = import_fs.default.readSync(0, buf, 0, CHUNK, null);
    } catch (err) {
      const code = err.code;
      if (code === "EAGAIN") {
        sleepSync(5);
        continue;
      }
      if (code === "EOF") break;
      throw err;
    }
    if (bytesRead === 0) break;
    out.push(Buffer.from(buf.subarray(0, bytesRead)));
  }
  return Buffer.concat(out).toString("utf-8");
}
function defaultWarn(message) {
  process.stderr.write(message.endsWith("\n") ? message : `${message}
`);
}
function splitFlag(arg) {
  if (!arg.startsWith("--")) return { flag: arg, inlineValue: void 0 };
  const eq = arg.indexOf("=");
  if (eq < 0) return { flag: arg, inlineValue: void 0 };
  return { flag: arg.slice(0, eq), inlineValue: arg.slice(eq + 1) };
}
function parseArgs(argv, options = {}) {
  const stdinIsTTY = options.stdinIsTTY ?? !!process.stdin.isTTY;
  const readStdin = options.readStdin ?? defaultReadStdin;
  const warn = options.warn ?? defaultWarn;
  let mode = "run";
  let promptFromFlag = null;
  let promptFromPositional = null;
  let streamThinking = false;
  let maxWaitSeconds = DEFAULT_MAX_WAIT_SECONDS;
  let firstByteTimeoutSeconds = DEFAULT_FIRST_BYTE_TIMEOUT_SECONDS;
  let readyTimeoutSeconds = DEFAULT_READY_TIMEOUT_SECONDS;
  let resumeSessionId = null;
  let streamJsonInput = false;
  const passThroughArgs = [];
  let i = 0;
  while (i < argv.length) {
    const raw = argv[i];
    const { flag, inlineValue } = splitFlag(raw);
    const consumeValue = () => {
      if (inlineValue !== void 0) return inlineValue;
      if (i + 1 >= argv.length) return void 0;
      const next = argv[i + 1];
      if (next.startsWith("-") && next.length > 1) return void 0;
      i += 1;
      return next;
    };
    if (flag === "--status") {
      mode = "status";
      i += 1;
      continue;
    }
    if (raw === "--") {
      i += 1;
      while (i < argv.length) {
        const tok = argv[i];
        if (promptFromPositional === null) {
          promptFromPositional = tok;
        } else {
          passThroughArgs.push(tok);
        }
        i += 1;
      }
      continue;
    }
    if (PROMPT_VALUE_FLAGS.has(flag)) {
      const value = consumeValue();
      if (value === void 0) {
        if (flag === "--prompt") warn(`maestro-p: ${flag} requires a value; ignoring.`);
      } else {
        promptFromFlag = value;
      }
      i += 1;
      continue;
    }
    if (flag === "--stream-thinking") {
      streamThinking = true;
      i += 1;
      continue;
    }
    if (flag === "--max-wait") {
      const value = consumeValue();
      if (value === void 0) {
        warn(`maestro-p: --max-wait requires a value; using default ${DEFAULT_MAX_WAIT_SECONDS}s.`);
      } else {
        const parsed = Number.parseInt(value, 10);
        if (Number.isFinite(parsed) && parsed > 0) {
          maxWaitSeconds = parsed;
        } else {
          warn(
            `maestro-p: --max-wait "${value}" is not a positive integer; using default ${DEFAULT_MAX_WAIT_SECONDS}s.`
          );
        }
      }
      i += 1;
      continue;
    }
    if (flag === "--first-byte-timeout") {
      const value = consumeValue();
      if (value === void 0) {
        warn(
          `maestro-p: --first-byte-timeout requires a value; using default ${DEFAULT_FIRST_BYTE_TIMEOUT_SECONDS}s.`
        );
      } else {
        const parsed = Number.parseInt(value, 10);
        if (Number.isFinite(parsed) && parsed > 0) {
          firstByteTimeoutSeconds = parsed;
        } else {
          warn(
            `maestro-p: --first-byte-timeout "${value}" is not a positive integer; using default ${DEFAULT_FIRST_BYTE_TIMEOUT_SECONDS}s.`
          );
        }
      }
      i += 1;
      continue;
    }
    if (flag === "--ready-timeout") {
      const value = consumeValue();
      if (value === void 0) {
        warn(
          `maestro-p: --ready-timeout requires a value; using default ${DEFAULT_READY_TIMEOUT_SECONDS}s.`
        );
      } else {
        const parsed = Number.parseInt(value, 10);
        if (Number.isFinite(parsed) && parsed > 0) {
          readyTimeoutSeconds = parsed;
        } else {
          warn(
            `maestro-p: --ready-timeout "${value}" is not a positive integer; using default ${DEFAULT_READY_TIMEOUT_SECONDS}s.`
          );
        }
      }
      i += 1;
      continue;
    }
    if (CONSUMED_BOOLEAN_FLAGS.has(flag)) {
      i += 1;
      continue;
    }
    if (STRIPPED_VALUE_FLAGS.has(flag)) {
      const value = inlineValue ?? (i + 1 < argv.length ? argv[i + 1] : void 0);
      if (value !== "stream-json") {
        const shown = value === void 0 ? flag : `${flag} ${value}`;
        warn(`maestro-p: ignoring ${shown} - maestro-p always writes stream-json.`);
      }
      if (inlineValue === void 0 && i + 1 < argv.length) {
        i += 1;
      }
      i += 1;
      continue;
    }
    if (flag === "--input-format") {
      const value = consumeValue();
      if (value === "stream-json") {
        streamJsonInput = true;
      } else if (value === void 0) {
        warn(`maestro-p: --input-format requires a value; ignoring.`);
      } else {
        warn(
          `maestro-p: ignoring --input-format ${value} - only stream-json is recognized; stdin will be treated as plain text.`
        );
      }
      i += 1;
      continue;
    }
    if (STRIPPED_BOOLEAN_FLAGS.has(flag)) {
      i += 1;
      continue;
    }
    if (flag === "--resume") {
      if (inlineValue !== void 0) {
        resumeSessionId = inlineValue;
        passThroughArgs.push(raw);
      } else if (i + 1 < argv.length) {
        resumeSessionId = argv[i + 1];
        passThroughArgs.push(raw, argv[i + 1]);
        i += 1;
      } else {
        passThroughArgs.push(raw);
      }
      i += 1;
      continue;
    }
    if (raw.startsWith("--")) {
      passThroughArgs.push(raw);
      const isKnownBoolean = KNOWN_CLAUDE_BOOLEAN_LONG_FLAGS.has(flag);
      if (!isKnownBoolean && inlineValue === void 0 && i + 1 < argv.length) {
        i += 1;
        passThroughArgs.push(argv[i]);
      }
      i += 1;
      continue;
    }
    if (raw.startsWith("-") && raw.length > 1) {
      passThroughArgs.push(raw);
      i += 1;
      continue;
    }
    if (promptFromPositional === null) {
      promptFromPositional = raw;
    } else {
      passThroughArgs.push(raw);
    }
    i += 1;
  }
  let prompt = null;
  if (mode === "status") {
    prompt = null;
  } else if (promptFromFlag !== null) {
    prompt = promptFromFlag;
    if (promptFromPositional !== null) {
      passThroughArgs.push(promptFromPositional);
    }
  } else if (promptFromPositional !== null) {
    prompt = promptFromPositional;
  } else if (!stdinIsTTY) {
    const stdinData = readStdin();
    const trimmed = stdinData.trim();
    if (trimmed.length > 0) {
      prompt = trimmed;
    }
  }
  if (firstByteTimeoutSeconds > maxWaitSeconds) {
    firstByteTimeoutSeconds = maxWaitSeconds;
  }
  if (readyTimeoutSeconds > firstByteTimeoutSeconds) {
    readyTimeoutSeconds = firstByteTimeoutSeconds;
  }
  return {
    prompt,
    mode,
    passThroughArgs,
    streamThinking,
    maxWaitSeconds,
    firstByteTimeoutSeconds,
    readyTimeoutSeconds,
    resumeSessionId,
    streamJsonInput
  };
}

// src/shared/providerAuthIdentity.ts
var ANTHROPIC_SECRET_ENV_KEYS = ["ANTHROPIC_AUTH_TOKEN", "ANTHROPIC_API_KEY"];
var CLOUD_PROVIDER_FLAGS = [
  { envVarName: "CLAUDE_CODE_USE_BEDROCK", label: "AWS Bedrock" },
  { envVarName: "CLAUDE_CODE_USE_VERTEX", label: "Google Vertex AI" }
];
var COPILOT_TOKEN_ENV_KEYS = ["COPILOT_GITHUB_TOKEN", "GH_TOKEN", "GITHUB_TOKEN"];
var OPENCODE_API_KEY_PATTERN = /^[A-Z][A-Z0-9_]*_API_KEY$/;
function envValue(env, key) {
  return (env[key] ?? "").trim();
}
function firstSetKey(env, keys) {
  return keys.find((key) => envValue(env, key) !== "");
}
function isFlagEnabled(value) {
  const normalized = value.toLowerCase();
  if (normalized === "") return false;
  return !["0", "false", "no", "off"].includes(normalized);
}
function baseUrlHost(raw) {
  try {
    return new URL(raw).host || raw;
  } catch {
    return raw;
  }
}
function classifyCredentialKind(toolType, env) {
  if (toolType === "claude-code") {
    for (const flag of CLOUD_PROVIDER_FLAGS) {
      if (isFlagEnabled(envValue(env, flag.envVarName))) {
        return { kind: "cloud-provider", envVarName: flag.envVarName, label: flag.label };
      }
    }
    const baseUrl = envValue(env, "ANTHROPIC_BASE_URL");
    if (baseUrl !== "") {
      return { kind: "gateway", envVarName: "ANTHROPIC_BASE_URL", label: baseUrlHost(baseUrl) };
    }
    const secretKey = firstSetKey(env, ANTHROPIC_SECRET_ENV_KEYS);
    if (secretKey) return { kind: "api-key", envVarName: secretKey };
    return { kind: "oauth", envVarName: "CLAUDE_CONFIG_DIR" };
  }
  if (toolType === "codex") {
    if (envValue(env, "OPENAI_API_KEY") !== "") {
      return { kind: "api-key", envVarName: "OPENAI_API_KEY" };
    }
    return { kind: "oauth", envVarName: "CODEX_HOME" };
  }
  if (toolType === "copilot-cli") {
    const tokenKey = firstSetKey(env, COPILOT_TOKEN_ENV_KEYS);
    if (tokenKey) return { kind: "api-key", envVarName: tokenKey };
    return { kind: "oauth" };
  }
  if (toolType === "opencode") {
    const secretKey = Object.keys(env).filter((key) => OPENCODE_API_KEY_PATTERN.test(key) || key === "ANTHROPIC_AUTH_TOKEN").filter((key) => envValue(env, key) !== "").sort()[0];
    if (secretKey) return { kind: "api-key", envVarName: secretKey };
    return { kind: "oauth", envVarName: "OPENCODE_CONFIG_DIR" };
  }
  return { kind: "oauth" };
}

// src/maestro-p/billing-mode.ts
var API_USAGE_BILLING_RE = /·\s*API\s*Usage\s*Billing/i;
function showsApiUsageBilling(text) {
  return API_USAGE_BILLING_RE.test(text);
}
function diagnoseApiUsageBilling(env, configDir) {
  const definedEnv = {};
  for (const [key, value] of Object.entries(env)) {
    if (value !== void 0) definedEnv[key] = value;
  }
  const credential = classifyCredentialKind("claude-code", definedEnv);
  if (credential.kind !== "oauth") {
    return {
      expected: true,
      reason: `claude is on API Usage Billing because ${credential.envVarName ?? "an API credential"} is set in its environment.`
    };
  }
  return {
    expected: false,
    reason: `claude started on API Usage Billing instead of a Claude subscription plan. If ${configDir} is logged in to a subscription, claude could not read that login from this environment (an unset USER variable is one known cause).`
  };
}

// src/maestro-p/child-env.ts
var os = __toESM(require("os"));
var CLAUDE_SESSION_IDENTITY_ENV_VARS = [
  "CLAUDECODE",
  "CLAUDE_CODE_SESSION_ID",
  "CLAUDE_CODE_CHILD_SESSION",
  "CLAUDE_CODE_ENTRYPOINT"
];
var LOGIN_NAME_ENV_VARS = ["USER", "LOGNAME"];
function osLoginName() {
  try {
    return os.userInfo().username || void 0;
  } catch {
    return void 0;
  }
}
function buildChildEnv(parentEnv = process.env, { platform = process.platform, loginName = osLoginName } = {}) {
  const env = { ...parentEnv };
  for (const key of CLAUDE_SESSION_IDENTITY_ENV_VARS) {
    delete env[key];
  }
  if (platform === "win32") return env;
  const missing = LOGIN_NAME_ENV_VARS.filter((key) => !env[key]?.trim());
  if (missing.length === 0) return env;
  const name = loginName();
  if (!name) return env;
  for (const key of missing) {
    env[key] = name;
  }
  return env;
}

// src/maestro-p/json-emitter.ts
var JsonEmitter = class {
  constructor() {
    this.initEmitted = false;
    this.finalEmitted = false;
    this.sessionId = "";
  }
  emitInit(options) {
    if (this.finalEmitted) {
      throw new Error("JsonEmitter: emitInit() called after final envelope");
    }
    if (this.initEmitted) {
      return;
    }
    this.initEmitted = true;
    this.sessionId = options.sessionId;
    this.writeLine({
      type: "system",
      subtype: "init",
      session_id: options.sessionId,
      model: options.model,
      cwd: options.cwd
    });
  }
  /**
   * `parentToolUseId` is the Task call a subagent's message belongs to, and
   * null on the main thread, the same as `claude -p` reports it.
   */
  emitAssistantMessage(message, parentToolUseId = null) {
    this.requireInitOpen("emitAssistantMessage");
    this.writeLine(this.messageEnvelope("assistant", message, parentToolUseId));
  }
  emitUserMessage(message, parentToolUseId = null) {
    this.requireInitOpen("emitUserMessage");
    this.writeLine(this.messageEnvelope("user", message, parentToolUseId));
  }
  messageEnvelope(type, message, parentToolUseId) {
    return { type, message, parent_tool_use_id: parentToolUseId, session_id: this.sessionId };
  }
  emitResult(options) {
    if (!this.initEmitted) {
      throw new Error("JsonEmitter: emitResult() called before emitInit()");
    }
    if (this.finalEmitted) {
      throw new Error("JsonEmitter: emitResult() called after final envelope");
    }
    this.finalEmitted = true;
    const envelope = {
      type: "result",
      subtype: options.isError ? "error_during_execution" : "success",
      session_id: options.sessionId,
      duration_ms: options.durationMs,
      is_error: options.isError
    };
    if (options.error !== void 0) envelope.error = options.error;
    if (options.result !== void 0) envelope.result = options.result;
    if (options.usage !== void 0) envelope.usage = options.usage;
    if (options.modelUsage !== void 0) envelope.modelUsage = options.modelUsage;
    if (options.totalCostUsd !== void 0) envelope.total_cost_usd = options.totalCostUsd;
    if (options.lastScreen) envelope.last_screen = options.lastScreen;
    this.writeLine(envelope);
  }
  emitStatus(snapshot) {
    if (this.finalEmitted) {
      throw new Error("JsonEmitter: emitStatus() called after final envelope");
    }
    this.finalEmitted = true;
    this.writeLine(snapshot);
  }
  requireInitOpen(methodName) {
    if (this.finalEmitted) {
      throw new Error(`JsonEmitter: ${methodName}() called after final envelope`);
    }
    if (!this.initEmitted) {
      throw new Error(`JsonEmitter: ${methodName}() called before emitInit()`);
    }
  }
  writeLine(obj) {
    try {
      process.stdout.write(`${JSON.stringify(obj)}
`);
    } catch (err) {
      const code = err?.code;
      if (code !== "EPIPE" && code !== "ERR_STREAM_DESTROYED") {
        throw err;
      }
    }
  }
};

// src/maestro-p/jsonl-tailer.ts
var import_node_events = require("node:events");
var fs2 = __toESM(require("fs"));
var DEFAULT_POLL_INTERVAL_MS = 75;
var DEFAULT_EXISTS_TIMEOUT_MS = 5e3;
var EXISTS_BACKOFF_INITIAL_MS = 25;
var EXISTS_BACKOFF_MAX_MS = 250;
var JsonlTailer = class extends import_node_events.EventEmitter {
  constructor(options) {
    super();
    this.lastOffset = 0;
    this.pendingBuffer = "";
    this.lastByteAt = 0;
    this.pollTimer = null;
    this.stopped = false;
    this.running = false;
    this.path = options.path;
    this.pollIntervalMs = options.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS;
    this.skipExisting = options.skipExisting ?? false;
    this.existsTimeoutMs = options.existsTimeoutMs ?? DEFAULT_EXISTS_TIMEOUT_MS;
  }
  async start() {
    if (this.running) {
      throw new Error("JsonlTailer.start() called twice");
    }
    await this.waitForFile();
    if (this.stopped) return;
    const stat = fs2.statSync(this.path);
    this.lastOffset = this.skipExisting ? stat.size : 0;
    this.lastByteAt = Date.now();
    this.running = true;
    this.scheduleNextPoll();
  }
  stop() {
    this.stopped = true;
    this.running = false;
    if (this.pollTimer) {
      clearTimeout(this.pollTimer);
      this.pollTimer = null;
    }
  }
  getLastByteAt() {
    return this.lastByteAt;
  }
  /**
   * Read and emit whatever the file holds now, without waiting for the next
   * poll. Used once the writer has exited, so rows it wrote on the way out
   * (claude's `cost-state`) are seen before the tailer is stopped.
   */
  drain() {
    this.pollOnce();
  }
  async waitForFile() {
    const deadline = Date.now() + this.existsTimeoutMs;
    let backoff = EXISTS_BACKOFF_INITIAL_MS;
    if (this.fileExists()) return;
    while (!this.stopped) {
      if (Date.now() >= deadline) {
        throw new Error(
          `JsonlTailer: file did not appear within ${this.existsTimeoutMs}ms: ${this.path}`
        );
      }
      await new Promise((resolve2) => setTimeout(resolve2, backoff));
      if (this.stopped) return;
      if (this.fileExists()) return;
      backoff = Math.min(backoff * 2, EXISTS_BACKOFF_MAX_MS);
    }
  }
  fileExists() {
    try {
      const stat = fs2.statSync(this.path);
      return stat.isFile();
    } catch (err) {
      if (err.code === "ENOENT") return false;
      throw err;
    }
  }
  scheduleNextPoll() {
    if (!this.running || this.stopped) return;
    this.pollTimer = setTimeout(() => {
      this.pollTimer = null;
      this.pollOnce();
      this.scheduleNextPoll();
    }, this.pollIntervalMs);
  }
  pollOnce() {
    if (!this.running || this.stopped) return;
    let stat;
    try {
      stat = fs2.statSync(this.path);
    } catch (err) {
      if (err.code === "ENOENT") return;
      throw err;
    }
    if (stat.size <= this.lastOffset) return;
    const length = stat.size - this.lastOffset;
    const buffer = Buffer.allocUnsafe(length);
    const fd = fs2.openSync(this.path, "r");
    let bytesRead;
    try {
      bytesRead = fs2.readSync(fd, buffer, 0, length, this.lastOffset);
    } finally {
      fs2.closeSync(fd);
    }
    if (bytesRead <= 0) return;
    const chunk = buffer.subarray(0, bytesRead).toString("utf-8");
    this.lastOffset += bytesRead;
    this.lastByteAt = Date.now();
    this.pendingBuffer += chunk;
    this.flushLines();
  }
  flushLines() {
    let nlIndex = this.pendingBuffer.indexOf("\n");
    while (nlIndex >= 0) {
      const line = this.pendingBuffer.slice(0, nlIndex);
      this.pendingBuffer = this.pendingBuffer.slice(nlIndex + 1);
      if (line.length > 0) {
        try {
          const parsed = JSON.parse(line);
          this.emit("entry", parsed);
        } catch (err) {
          const payload = { line, error: err };
          this.emit("parse-error", payload);
        }
      }
      nlIndex = this.pendingBuffer.indexOf("\n");
    }
  }
};

// src/shared/stringUtils.ts
function stripAnsiCodes(text) {
  let result = text.replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, "");
  result = result.replace(/\x1b[=>]/g, "");
  result = result.replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)?/g, "");
  result = result.replace(/\]1337;[^\x07]*\x07/g, "");
  result = result.replace(/\]133;[^\x07]*\x07/g, "");
  result = result.replace(/\]7;[^\x07]*\x07/g, "");
  result = result.replace(/\]1337;[^\]\x07\x1b]*(?=\])/g, "");
  result = result.replace(/\]133;[^\]\x07\x1b]*(?=\])/g, "");
  result = result.replace(/\]7;[^\]\x07\x1b]*(?=\])/g, "");
  result = result.replace(/\]1337;ShellIntegrationVersion=[\d;a-zA-Z=]*/g, "");
  result = result.replace(/\]1337;(?:RemoteHost|User|HostName)=[^\/\]\x07\{]*/g, "");
  result = result.replace(/\]1337;CurrentDir=[^\]\x07\{]*(?=[\{\/]|$)/g, "");
  result = result.replace(/\]133;[A-Z](?=[\/\{])/g, "");
  result = result.replace(/\]7;[^\/\]\x07\{]*(?=[\/\{])/g, "");
  result = result.replace(/^\]1337;[^\]\x07]*$/g, "");
  result = result.replace(/^\]133;[^\]\x07]*$/g, "");
  result = result.replace(/^\]7;[^\]\x07]*$/g, "");
  result = result.replace(/\x07/g, "");
  return result;
}

// src/maestro-p/local-command-row.ts
var OUTPUT_TAG = /<local-command-(stdout|stderr)>([\s\S]*?)<\/local-command-\1>/g;
var UNKNOWN_COMMAND = /^Unknown command: \/\S+/;
function isSlashCommandPrompt(prompt) {
  return prompt.trimStart().startsWith("/");
}
function localCommandOutput(entry) {
  if (!entry || typeof entry !== "object") return null;
  const e = entry;
  let content;
  if (e.type === "system" && e.subtype === "local_command") {
    content = e.content;
  } else if (e.type === "user" && e.isMeta !== true && e.message && typeof e.message === "object") {
    content = e.message.content;
  } else {
    return null;
  }
  const text = contentText(content);
  if (text === null) return null;
  const parts = [];
  let matched = false;
  for (const match of text.matchAll(OUTPUT_TAG)) {
    matched = true;
    parts.push(stripAnsiCodes(match[2]).trim());
  }
  return matched ? parts.filter(Boolean).join("\n") : null;
}
function unknownSlashCommandError(entry) {
  if (!entry || typeof entry !== "object") return null;
  const e = entry;
  if (e.type !== "system" || e.subtype !== "informational" || typeof e.content !== "string") {
    return null;
  }
  const text = stripAnsiCodes(e.content).trim();
  return UNKNOWN_COMMAND.test(text) ? text : null;
}
function contentText(content) {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return null;
  let text = "";
  for (const block of content) {
    if (!block || typeof block !== "object") continue;
    const { type, text: blockText } = block;
    if (type === "tool_result") return null;
    if (type === "text" && typeof blockText === "string") text += blockText;
  }
  return text;
}

// src/maestro-p/plan-mode.ts
var EXIT_PLAN_MODE_TOOL = "ExitPlanMode";
function extractExitPlanText(message) {
  if (!message || typeof message !== "object") return null;
  const content = message.content;
  if (!Array.isArray(content)) return null;
  for (const block of content) {
    if (!block || typeof block !== "object" || block.type !== "tool_use" || block.name !== EXIT_PLAN_MODE_TOOL) {
      continue;
    }
    const input = block.input;
    const plan = input && typeof input === "object" ? input.plan : void 0;
    return typeof plan === "string" ? plan : "";
  }
  return null;
}

// src/shared/askUserQuestion.ts
var ASK_USER_QUESTION_TOOL = "AskUserQuestion";
function asString(value) {
  return typeof value === "string" && value.length > 0 ? value : void 0;
}
function parseOptions(raw) {
  if (!Array.isArray(raw)) {
    return [];
  }
  const options = [];
  for (const entry of raw) {
    if (typeof entry === "string") {
      const label = asString(entry);
      if (label) {
        options.push({ label });
      }
      continue;
    }
    if (entry && typeof entry === "object") {
      const obj = entry;
      const label = asString(obj.label);
      if (!label) {
        continue;
      }
      const description = asString(obj.description);
      options.push(description ? { label, description } : { label });
    }
  }
  return options;
}
function parseQuestion(raw) {
  if (!raw || typeof raw !== "object") {
    return null;
  }
  const obj = raw;
  const question = asString(obj.question);
  if (!question) {
    return null;
  }
  return {
    question,
    header: asString(obj.header),
    options: parseOptions(obj.options),
    multiSelect: obj.multiSelect === true
  };
}
function parseAskUserQuestions(input) {
  if (!input || typeof input !== "object") {
    return [];
  }
  const rawQuestions = input.questions;
  if (!Array.isArray(rawQuestions)) {
    return [];
  }
  const questions = [];
  for (const raw of rawQuestions) {
    const parsed = parseQuestion(raw);
    if (parsed) {
      questions.push(parsed);
    }
  }
  return questions;
}
function formatAskUserQuestionsAsText(questions) {
  const numbered = questions.length > 1;
  const blocks = questions.map((q, index) => {
    const prefix = numbered ? `Q${index + 1}. ` : "";
    const header = q.header ? `**${q.header}:** ` : "";
    const lines = [`${prefix}${header}${q.question}`];
    if (q.options.length > 0) {
      lines.push("");
      q.options.forEach((option, optionIndex) => {
        const description = option.description ? ` - ${option.description}` : "";
        lines.push(`${optionIndex + 1}. **${option.label}**${description}`);
      });
    }
    if (q.multiSelect) {
      lines.push("", "_Pick one or more._");
    }
    return lines.join("\n");
  });
  return blocks.join("\n\n");
}

// src/maestro-p/ask-user-question.ts
function extractAskUserQuestionText(message) {
  if (!message || typeof message !== "object") return null;
  const content = message.content;
  if (!Array.isArray(content)) return null;
  for (const block of content) {
    if (!block || typeof block !== "object" || block.type !== "tool_use" || block.name !== ASK_USER_QUESTION_TOOL) {
      continue;
    }
    const questions = parseAskUserQuestions(block.input);
    if (questions.length === 0) continue;
    return formatAskUserQuestionsAsText(questions);
  }
  return null;
}

// src/maestro-p/prompt-echo.ts
var IGNORED_CHARS = /[\s\p{Cc}]+/gu;
var IGNORED_CHAR = /[\s\p{Cc}]/u;
var PASTE_MARKERS = /<\/?pasted_content id="[^"]*">/g;
var MISSING_SNIPPET_CHARS = 80;
function stripPasteMarkers(text) {
  return text.replace(PASTE_MARKERS, "");
}
function normalizePromptForEcho(text) {
  return stripPasteMarkers(text.normalize("NFC")).replace(IGNORED_CHARS, "");
}
function isPromptEchoVerifiable(prompt) {
  const trimmed = prompt.trimStart();
  if (trimmed.startsWith("/") || trimmed.startsWith("!")) return false;
  return normalizePromptForEcho(trimmed).length > 0;
}
function promptEchoText(entry) {
  if (entry.type !== "user" || entry.isMeta === true || entry.isCompactSummary === true) {
    return null;
  }
  const message = entry.message;
  if (!message || typeof message !== "object") return null;
  const content = message.content;
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return null;
  let text = "";
  let sawText = false;
  for (const block of content) {
    if (!block || typeof block !== "object") continue;
    const { type, text: blockText } = block;
    if (type === "tool_result") return null;
    if (type === "text" && typeof blockText === "string") {
      text += blockText;
      sawText = true;
    }
  }
  return sawText ? text : null;
}
function checkPromptEcho(sent, received) {
  const want = normalizePromptForEcho(sent);
  const got = normalizePromptForEcho(received);
  if (got.includes(want)) return null;
  let common = 0;
  while (common < want.length && common < got.length && want[common] === got[common]) {
    common += 1;
  }
  const composed = stripPasteMarkers(sent.normalize("NFC"));
  const start = originalOffset(composed, common);
  return {
    sentBytes: Buffer.byteLength(sent, "utf8"),
    receivedBytes: Buffer.byteLength(received, "utf8"),
    missingFrom: composed.slice(start, start + MISSING_SNIPPET_CHARS).replace(/\s+/g, " ").trim()
  };
}
function originalOffset(text, normalizedOffset) {
  let kept = 0;
  for (let i = 0; i < text.length; i += 1) {
    if (IGNORED_CHAR.test(text[i])) continue;
    if (kept === normalizedOffset) return i;
    kept += 1;
  }
  return text.length;
}

// src/maestro-p/turn-start.ts
function isPreTurnRow(entry) {
  if (!entry || typeof entry !== "object") return false;
  const row = entry;
  if (row.type !== "attachment" || !row.attachment || typeof row.attachment !== "object") {
    return false;
  }
  return row.attachment.hookEvent === "SessionStart";
}

// src/maestro-p/reply-text.ts
function collectAssistantText(message) {
  if (!message || typeof message !== "object") return "";
  const content = message.content;
  if (!Array.isArray(content)) return "";
  let out = "";
  for (const block of content) {
    if (block && typeof block === "object" && block.type === "text" && typeof block.text === "string") {
      out += block.text;
    }
  }
  return out;
}
var ReplyText = class {
  constructor() {
    this.current = "";
    this.previous = "";
  }
  /** An assistant row: its text belongs to the segment in progress. */
  addAssistant(message) {
    this.current += collectAssistantText(message);
  }
  /** A tool_result row: what came before it was narration, not the reply. */
  addToolResult() {
    if (this.current) this.previous = this.current;
    this.current = "";
  }
  /** Append a block (an ExitPlanMode plan) unless the reply already holds it. */
  appendIfMissing(text) {
    if (!text || this.text.includes(text)) return;
    const base = this.text;
    this.current = base ? `${base}

${text}` : text;
  }
  /** Use `text` as the reply only when nothing else was produced. */
  setIfEmpty(text) {
    if (text && !this.text) this.current = text;
  }
  get text() {
    return this.current || this.previous;
  }
};

// src/maestro-p/session-watcher.ts
var path = __toESM(require("path"));
var import_fs2 = require("fs");
var DEFAULT_DISCOVERY_TIMEOUT_MS = 1e4;
var DEFAULT_DISCOVERY_POLL_INTERVAL_MS = 75;
function cwdSlug(cwd) {
  const trimmed = cwd.replace(/[/\\]+$/, "");
  const normalized = trimmed === "" || /^[a-zA-Z]:$/.test(trimmed) ? cwd : trimmed;
  return normalized.replace(/[^a-zA-Z0-9]/g, "-");
}
function sessionTranscriptPath(configDir, cwd, sessionId) {
  return path.join(configDir, "projects", cwdSlug(cwd), `${sessionId}.jsonl`);
}
function noConversationFoundMessage(sessionId) {
  return `No conversation found with session ID: ${sessionId}`;
}
async function discoverSessionId(options) {
  const timeoutMs = options.timeoutMs ?? DEFAULT_DISCOVERY_TIMEOUT_MS;
  const pollIntervalMs = options.pollIntervalMs ?? DEFAULT_DISCOVERY_POLL_INTERVAL_MS;
  const projectsDir = path.join(options.configDir, "projects", cwdSlug(options.cwd));
  const deadline = Date.now() + timeoutMs;
  for (; ; ) {
    const candidate = options.expectSessionId ? await findExpectedJsonl(projectsDir, options.expectSessionId) : await findEarliestNewJsonl(projectsDir, options.spawnTimestamp, options.excludeSessionIds);
    if (candidate) {
      return { sessionId: candidate.sessionId, jsonlPath: candidate.jsonlPath };
    }
    if (Date.now() >= deadline) {
      const detail = options.expectSessionId ? `session ${options.expectSessionId}.jsonl did not appear` : "no new .jsonl appeared";
      throw new Error(`session-watcher: ${detail} in ${projectsDir} within ${timeoutMs}ms`);
    }
    await sleep(pollIntervalMs);
  }
}
async function findExpectedJsonl(projectsDir, sessionId) {
  const jsonlPath = path.join(projectsDir, `${sessionId}.jsonl`);
  try {
    const stat = await import_fs2.promises.stat(jsonlPath);
    if (!stat.isFile()) return null;
  } catch (err) {
    if (err.code === "ENOENT") return null;
    throw err;
  }
  return { sessionId, jsonlPath, createdMs: 0 };
}
async function findEarliestNewJsonl(projectsDir, spawnTimestamp, exclude) {
  let entries;
  try {
    entries = await import_fs2.promises.readdir(projectsDir);
  } catch (err) {
    if (err.code === "ENOENT") return null;
    throw err;
  }
  let best = null;
  for (const name of entries) {
    if (!name.endsWith(".jsonl")) continue;
    if (exclude?.has(name.slice(0, -".jsonl".length))) continue;
    const fullPath = path.join(projectsDir, name);
    let stat;
    try {
      stat = await import_fs2.promises.stat(fullPath);
    } catch (err) {
      if (err.code === "ENOENT") continue;
      throw err;
    }
    if (!stat.isFile()) continue;
    const createdMs = stat.birthtimeMs && stat.birthtimeMs > 0 ? stat.birthtimeMs : stat.mtimeMs;
    if (createdMs < spawnTimestamp) continue;
    if (!best || createdMs < best.createdMs) {
      best = {
        sessionId: name.slice(0, -".jsonl".length),
        jsonlPath: fullPath,
        createdMs
      };
    }
  }
  return best;
}
var SESSION_JSONL = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.jsonl$/i;
async function findLatestSessionId(configDir, cwd) {
  const projectsDir = path.join(configDir, "projects", cwdSlug(cwd));
  let entries;
  try {
    entries = await import_fs2.promises.readdir(projectsDir);
  } catch (err) {
    if (err.code === "ENOENT") return null;
    throw err;
  }
  let latest = null;
  for (const name of entries) {
    if (!SESSION_JSONL.test(name)) continue;
    let stat;
    try {
      stat = await import_fs2.promises.stat(path.join(projectsDir, name));
    } catch (err) {
      if (err.code === "ENOENT") continue;
      throw err;
    }
    if (!stat.isFile()) continue;
    if (!latest || stat.mtimeMs > latest.mtimeMs) {
      latest = { sessionId: name.slice(0, -".jsonl".length), mtimeMs: stat.mtimeMs };
    }
  }
  return latest?.sessionId ?? null;
}
function sleep(ms) {
  return new Promise((resolve2) => setTimeout(resolve2, ms));
}

// src/maestro-p/stop-signals.ts
var STOP_SIGNALS = ["SIGINT", "SIGTERM"];
var STOP_EXIT_CODES = {
  SIGINT: 130,
  SIGTERM: 143
};
function installStopSignalHandlers(handlers, target = process) {
  let stopping = false;
  const listener = (signal) => {
    if (stopping) {
      handlers.onForce(signal);
      return;
    }
    stopping = true;
    handlers.onStop(signal);
  };
  for (const signal of STOP_SIGNALS) target.on(signal, listener);
  return () => {
    for (const signal of STOP_SIGNALS) target.off(signal, listener);
  };
}

// src/maestro-p/stream-json-input.ts
var fs3 = __toESM(require("fs"));
var os2 = __toESM(require("os"));
var path2 = __toESM(require("path"));
var SAFE_MEDIA_TYPE_RE = /^image\/[a-z0-9.+-]+$/i;
function extToFilename(mediaType, index) {
  if (!SAFE_MEDIA_TYPE_RE.test(mediaType)) return null;
  const ext = mediaType.split("/")[1].split("+")[0] || "png";
  return `maestro-p-image-${process.pid}-${Date.now()}-${index}.${ext}`;
}
function translateStreamJsonInput(raw) {
  const trimmed = raw.trim();
  if (trimmed.length === 0) return null;
  let parsed;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== "object") return null;
  const envelope = parsed;
  const message = envelope.message;
  if (!message) return null;
  const content = message.content;
  if (!Array.isArray(content)) return null;
  const tmpDir = os2.tmpdir();
  const imagePaths = [];
  const textParts = [];
  for (const block of content) {
    if (!block || typeof block !== "object") continue;
    const b = block;
    const type = b.type;
    if (type === "text" && typeof b.text === "string") {
      textParts.push(b.text);
      continue;
    }
    if (type === "image") {
      const source = b.source;
      if (!source || source.type !== "base64") continue;
      const data = source.data;
      const mediaType = source.media_type;
      if (typeof data !== "string" || typeof mediaType !== "string") continue;
      const filename = extToFilename(mediaType, imagePaths.length);
      if (!filename) continue;
      const fullPath = path2.join(tmpDir, filename);
      try {
        fs3.writeFileSync(fullPath, Buffer.from(data, "base64"), { mode: 384 });
        imagePaths.push(fullPath);
      } catch (err) {
        process.stderr.write(
          `maestro-p: failed to write stream-json image to ${fullPath}: ${err.message}
`
        );
      }
    }
  }
  const text = textParts.join(" ");
  const mentions = imagePaths.map((p) => `@${p}`).join(" ");
  const prompt = mentions.length > 0 ? text.length > 0 ? `${mentions} ${text}` : mentions : text;
  return { prompt, imagePaths };
}
function cleanupStreamJsonImages(paths) {
  for (const p of paths) {
    try {
      fs3.unlinkSync(p);
    } catch {
    }
  }
}

// src/maestro-p/timeout-report.ts
function formatScreenTailReport(message, screenTail) {
  return `maestro-p: ${message}
maestro-p: last screen at timeout (ANSI-stripped tail):
${screenTail}
`;
}
function idleTimeoutMessage(idleMs, maxWaitSeconds) {
  const idleSeconds = Math.round(idleMs / 1e3);
  return `no transcript output for ${idleSeconds}s (--max-wait ${maxWaitSeconds}s) - claude stopped writing to its transcript, likely parked on a permission prompt, a modal, or a hung tool or API call. Failing with timeout.`;
}
function startupDialogBlockedMessage(option) {
  return `claude is showing a startup prompt maestro-p does not know, and its highlighted option is "${option}", so pressing Enter would end the run. Nothing was sent to the model. Answer the prompt once by running claude in this folder with the same flags. Failing with startup_dialog_blocked.`;
}
function readyTimeoutMessage(readyTimeoutSeconds) {
  return `claude TUI did not reach its input prompt within ${readyTimeoutSeconds}s (--ready-timeout) - it is still booting (a loaded host, slow MCP servers or plugins) or parked on a startup modal. Nothing was sent to the model. Failing with ready_timeout.`;
}

// src/maestro-p/tui-driver.ts
var import_node_events2 = require("node:events");
var pty = __toESM(require("node-pty"));

// src/shared/platformDetection.ts
var SHIM_PLATFORM = "browser";
function getPlatform() {
  const g = globalThis;
  const fromProcess = g.process?.platform;
  if (fromProcess && fromProcess !== SHIM_PLATFORM) return fromProcess;
  if (g.maestro?.platform) return g.maestro.platform;
  return "linux";
}
function isWindows() {
  return getPlatform() === "win32";
}

// src/shared/ptyKill.ts
function killPty(ptyProcess, signal) {
  ptyProcess.kill(isWindows() ? void 0 : signal);
}

// src/maestro-p/add-dir-prompt.ts
var fs4 = __toESM(require("node:fs"));
var path3 = __toESM(require("node:path"));
var ADD_DIR_PROMPT_REGEX = /Adding\s*a\s*new\s*directory/i;
var ADD_DIR_SELECTOR_YES_REGEX = /❯\s*(?:\d+\.\s*)?Yes,?\s*add\s*it/gi;
var HEADING_ROW_REGEX = /Adding a new directory:?/i;
function endsVariadic(token) {
  return isFlagToken(token) || /^-[A-Za-z]/.test(token);
}
function normalizeDir(dir, cwd) {
  return path3.resolve(cwd, dir);
}
function grantedAddDirs(args, cwd) {
  const dirs = /* @__PURE__ */ new Set();
  const add = (dir) => {
    if (dir.length === 0) return;
    const resolved = normalizeDir(dir, cwd);
    dirs.add(resolved);
    try {
      dirs.add(fs4.realpathSync.native(resolved));
    } catch {
    }
  };
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (arg.startsWith("--add-dir=")) {
      add(arg.slice("--add-dir=".length));
      continue;
    }
    if (arg !== "--add-dir") continue;
    while (i + 1 < args.length && !endsVariadic(args[i + 1])) {
      i += 1;
      add(args[i]);
    }
  }
  return dirs;
}
function addDirPromptPaths(screen) {
  const rows = screen.split("\n");
  let heading = -1;
  for (let i2 = rows.length - 1; i2 >= 0; i2 -= 1) {
    if (HEADING_ROW_REGEX.test(rows[i2])) {
      heading = i2;
      break;
    }
  }
  if (heading < 0) return null;
  const sameRow = rows[heading].replace(/^.*?Adding a new directory:?/i, "").trim();
  if (sameRow.length > 0) return [sameRow];
  let i = heading + 1;
  while (i < rows.length && rows[i].trim() === "") i += 1;
  const parts = [];
  while (i < rows.length && rows[i].trim() !== "") {
    parts.push(rows[i].trim());
    i += 1;
  }
  if (parts.length === 0 || i >= rows.length) return null;
  return parts.length === 1 ? parts : [parts.join(""), parts.join(" ")];
}
function isGrantedAddDir(shown, granted, cwd) {
  return shown.some((dir) => granted.has(normalizeDir(dir, cwd)));
}

// src/maestro-p/screen-replay.ts
var ALT_SCREEN_MODES = /* @__PURE__ */ new Set([47, 1047, 1049]);
var CSI_RE = /\x1b\[([?>=<]?)([0-9;:]*)[ -/]*([@-~])/y;
function capturedAlternateScreen(raw) {
  return /\x1b\[\?(?:47|1047|1049)h/.test(raw);
}
function replayTerminalScreen(raw) {
  let grid = [];
  let mainGrid = null;
  let lastAltGrid = null;
  let row = 0;
  let col = 0;
  let saved = { row: 0, col: 0 };
  const line = (r) => {
    while (grid.length <= r) grid.push([]);
    return grid[r];
  };
  let i = 0;
  while (i < raw.length) {
    const ch = raw[i];
    if (ch === "\x1B") {
      const next = raw[i + 1];
      if (next === "[") {
        CSI_RE.lastIndex = i;
        const m = CSI_RE.exec(raw);
        if (!m) {
          i += 2;
          continue;
        }
        i = CSI_RE.lastIndex;
        const [, prefix, rawParams, final] = m;
        const params = rawParams.split(/[;:]/).map((p) => p === "" ? 0 : parseInt(p, 10));
        const n = Math.max(1, params[0] || 1);
        if (prefix === "?") {
          if ((final === "h" || final === "l") && params.some((p) => ALT_SCREEN_MODES.has(p))) {
            if (final === "h" && mainGrid === null) {
              mainGrid = grid;
              grid = [];
            } else if (final === "l" && mainGrid !== null) {
              lastAltGrid = grid;
              grid = mainGrid;
              mainGrid = null;
            }
          }
          continue;
        }
        if (prefix !== "") continue;
        switch (final) {
          case "A":
            row = Math.max(0, row - n);
            break;
          case "B":
          case "e":
            row += n;
            break;
          case "C":
          case "a":
            col += n;
            break;
          case "D":
            col = Math.max(0, col - n);
            break;
          case "E":
            row += n;
            col = 0;
            break;
          case "F":
            row = Math.max(0, row - n);
            col = 0;
            break;
          case "G":
          case "`":
            col = n - 1;
            break;
          case "d":
            row = n - 1;
            break;
          case "H":
          case "f":
            row = Math.max(1, params[0] || 1) - 1;
            col = Math.max(1, params[1] || 1) - 1;
            break;
          case "K": {
            const cells = line(row);
            if (params[0] === 1) {
              for (let k = 0; k <= col; k++) cells[k] = " ";
            } else if (params[0] === 2) {
              cells.length = 0;
            } else if (cells.length > col) {
              cells.length = col;
            }
            break;
          }
          case "J":
            if (params[0] === 1) {
              for (let r = 0; r < row; r++) line(r).length = 0;
              const cells = line(row);
              for (let k = 0; k <= col; k++) cells[k] = " ";
            } else if (params[0] === 2 || params[0] === 3) {
              grid.length = 0;
            } else {
              const cells = line(row);
              if (cells.length > col) cells.length = col;
              if (grid.length > row + 1) grid.length = row + 1;
            }
            break;
          case "X": {
            const cells = line(row);
            for (let k = col; k < col + n; k++) cells[k] = " ";
            break;
          }
          case "s":
            saved = { row, col };
            break;
          case "u":
            ({ row, col } = saved);
            break;
        }
        continue;
      }
      if (next === "]" || next === "P" || next === "_" || next === "^") {
        let end = i + 2;
        while (end < raw.length && raw[end] !== "\x07" && !(raw[end] === "\x1B" && raw[end + 1] === "\\")) {
          end++;
        }
        i = raw[end] === "\x07" ? end + 1 : end + 2;
        continue;
      }
      if (next === "7") {
        saved = { row, col };
      } else if (next === "8") {
        ({ row, col } = saved);
      } else if (next === "M") {
        row = Math.max(0, row - 1);
      } else if (next === "D") {
        row++;
      } else if (next === "E") {
        row++;
        col = 0;
      } else if (next === "c") {
        grid.length = 0;
        row = 0;
        col = 0;
      } else if (next === "(" || next === ")" || next === "*" || next === "+") {
        i++;
      }
      i += 2;
      continue;
    }
    if (ch === "\r") {
      col = 0;
    } else if (ch === "\n") {
      row++;
      col = 0;
    } else if (ch === "\b") {
      col = Math.max(0, col - 1);
    } else if (ch === "	") {
      col = (Math.floor(col / 8) + 1) * 8;
    } else if (ch >= " ") {
      const glyph = String.fromCodePoint(raw.codePointAt(i));
      line(row)[col] = glyph;
      col++;
      i += glyph.length;
      continue;
    }
    i++;
  }
  const screen = mainGrid !== null ? grid : lastAltGrid ?? grid;
  return screen.map(
    (cells) => Array.from(cells, (cell) => cell ?? " ").join("").trimEnd()
  ).join("\n").replace(/\n+$/, "");
}

// src/maestro-p/tui-driver.ts
var DEFAULT_COLS = 200;
var DEFAULT_ROWS = 50;
var QUIT_GRACE_MS = 2e3;
var SEND_ENTER_DELAY_MS = 80;
var SUBMIT_ENTER_RETRIES = 4;
var SUBMIT_ENTER_RETRY_INTERVAL_MS = 750;
var PROMPT_CHUNK_MAX_BYTES = 256;
var PROMPT_CHUNK_INTERVAL_MS = 20;
var PROMPT_CHUNK_DRAIN_TIMEOUT_MS = 250;
var PROMPT_MAX_UNDRAINED_CHUNKS = 2;
var PROMPT_STALL_DRAIN_TIMEOUT_MS = 3e4;
var PROMPT_SETTLE_QUIET_MS = 300;
var PROMPT_SETTLE_MAX_MS = 3e3;
var PROMPT_TAB_SPACES = 4;
function expandPromptTabs(text) {
  return text.replace(/\t/g, " ".repeat(PROMPT_TAB_SPACES));
}
function chunkPromptForPty(text, maxBytes = PROMPT_CHUNK_MAX_BYTES) {
  const chunks = [];
  let current = "";
  let currentBytes = 0;
  for (const char of text) {
    const bytes = Buffer.byteLength(char, "utf8");
    if (currentBytes + bytes > maxBytes && current.length > 0) {
      chunks.push(current);
      current = "";
      currentBytes = 0;
    }
    current += char;
    currentBytes += bytes;
  }
  if (current.length > 0) chunks.push(current);
  return chunks;
}
var ROLLING_BUFFER_CAP = 16 * 1024;
var READY_REGEX = /[›❯]\s/;
var LIMIT_REGEX = /\b(?:5-hour|weekly)\s+limit\s+(?:reached|exceeded)\b|\bClaude(?:\s+AI)?\s+usage\s+limit\s+reached\b|^[^\w]*you\s*(?:'|’)?\s*ve\s+hit\s+your\s+(?:session|weekly|5[\s-]?hour|opus|usage)\s+limit\b/i;
var TRUST_PROMPT_REGEX = /trust\s*this\s*folder|Yes,?\s*I\s*trust/i;
var TRUST_SELECTOR_NO_REGEX = /❯\s*(?:\d+\.\s*)?No,?\s*exit/gi;
var TRUST_SELECTOR_YES_REGEX = /❯\s*(?:\d+\.\s*)?Yes,?\s*I\s*trust/gi;
var TRUST_CONFIRM_QUIET_MS = 250;
var TRUST_REPAINT_WAIT_MS = 400;
var TRUST_MAX_DOWNS = 4;
function lastMatchIndex(re, text) {
  re.lastIndex = 0;
  let at = -1;
  let match;
  while ((match = re.exec(text)) !== null) at = match.index;
  return at;
}
var TRUST_DIALOG_YES_REGEX = {
  workspace: TRUST_SELECTOR_YES_REGEX,
  "add-dir": ADD_DIR_SELECTOR_YES_REGEX
};
var STARTUP_CAPTURE_CAP = 256 * 1024;
var REFUSAL_OPTION_REGEX = /❯\s*(?:\d+\.\s*)?((?:No|Exit|Cancel|Deny|Decline|Reject|Quit)\b.*)$/i;
function selectedRefusalOption(screen) {
  const rows = screen.split("\n");
  for (let i = rows.length - 1; i >= 0; i -= 1) {
    if (!rows[i].includes("\u276F")) continue;
    const match = REFUSAL_OPTION_REGEX.exec(rows[i]);
    return match ? match[1].trim() : null;
  }
  return null;
}
var DIALOG_FOOTER_REGEX = /Enter\s*to\s*confirm|Esc\s*to\s*(?:cancel|exit)/i;
var FAILURE_SCREEN_MAX_ROWS = 24;
function latestTrustSelection(text, dialog = "workspace") {
  const no = lastMatchIndex(TRUST_SELECTOR_NO_REGEX, text);
  const yes = lastMatchIndex(TRUST_DIALOG_YES_REGEX[dialog], text);
  if (yes > no) return "yes";
  return no >= 0 ? "no" : null;
}
var BYPASS_PROMPT_REGEX = /Bypass\s*Permissions\s*mode|Yes,?\s*I\s*accept/i;
var ARROW_DOWN = "\x1B[B";
var READY_TAP_INTERVAL_MS = 1500;
var READY_MAX_TAPS = 3;
var READY_TIMEOUT_MS = 8e3;
var TuiDriver = class extends import_node_events2.EventEmitter {
  constructor(options) {
    super();
    this.ptyProcess = null;
    this.onDataDisposable = null;
    this.onExitDisposable = null;
    this.rollingBuffer = "";
    this.lineBuffer = "";
    /** Full raw PTY accumulator for --status parsing. Populated only when options.captureScreen is set. */
    this.screenCapture = "";
    /** Date.now() of the last PTY output chunk; send() waits for it to go stale. */
    this.lastDataAt = 0;
    /** Resolvers waiting on the next PTY paint. See waitForPaint(). */
    this.paintWaiters = [];
    this.readyEmitted = false;
    this.limitEmitted = false;
    this.apiBillingEmitted = false;
    /** Set once send() starts typing; the billing check reads the screen only before that. */
    this.inputTyped = false;
    this.trustHandled = false;
    /**
     * A trust dialog is parked on "No, exit" and the driver may not move it: the
     * folder-trust prompt without acceptWorkspaceTrust, or an add-dir prompt for
     * a directory the caller did not grant. Terminal: no Enter is ever written
     * after this, since any Enter would confirm "No, exit" and claude would quit
     * with nothing to say why.
     */
    this.trustRefused = false;
    /** Raw output until `ready`, replayed to read an add-dir dialog's path. */
    this.startupCapture = "";
    /**
     * An add-dir dialog is on screen and not answered yet. Its `❯` is not the
     * input prompt, and a blind Enter would confirm its "No, exit" default.
     */
    this.addDirPromptOpen = false;
    this.bypassHandled = false;
    /** Trust-prompt selection in progress (acceptWorkspaceTrust only). */
    this.trustSelection = null;
    this.exited = false;
    this.tapsSent = 0;
    this.tapTimer = null;
    this.readyTimeoutTimer = null;
    this.options = options;
    this.grantedAddDirs = grantedAddDirs(options.args, options.cwd);
  }
  async start() {
    if (this.ptyProcess) {
      throw new Error("TuiDriver.start() called twice");
    }
    const { binPath, args, cwd, env, cols = DEFAULT_COLS, rows = DEFAULT_ROWS } = this.options;
    const ptyEnv = {
      ...env,
      TERM: "xterm-256color"
    };
    this.ptyProcess = pty.spawn(binPath, args, {
      name: "xterm-256color",
      cols,
      rows,
      cwd,
      env: ptyEnv
    });
    this.onDataDisposable = this.ptyProcess.onData((data) => this.handleData(data));
    this.onExitDisposable = this.ptyProcess.onExit(({ exitCode }) => this.handleExit(exitCode));
    this.tapTimer = setInterval(() => {
      if (this.readyEmitted || this.exited) {
        this.clearReadyTimers();
        return;
      }
      this.tryUnblockTap();
      if (this.tapsSent >= READY_MAX_TAPS && this.tapTimer) {
        clearInterval(this.tapTimer);
        this.tapTimer = null;
      }
    }, READY_TAP_INTERVAL_MS);
    this.readyTimeoutTimer = setTimeout(() => {
      if (this.readyEmitted || this.exited) return;
      this.clearReadyTimers();
      this.emit("ready-timeout");
    }, this.options.readyTimeoutMs ?? READY_TIMEOUT_MS);
  }
  // Shared budget for both the trust-regex fast-path and the periodic
  // tap loop. Returns true when a tap was actually written. Any path
  // that dispatches Enter as part of ready unblocking goes through here
  // so READY_MAX_TAPS is a single global cap, not per-source.
  tryUnblockTap() {
    if (this.exited) return false;
    if (this.isSelectingTrust()) return false;
    if (this.trustRefused) return false;
    if (this.addDirPromptOpen) return false;
    if (this.handleBypassPrompt()) return true;
    if (this.tapsSent >= READY_MAX_TAPS) return false;
    if (this.blockRefusingDialog(false)) return false;
    try {
      this.ptyProcess?.write("\r");
    } catch {
      return false;
    }
    this.tapsSent += 1;
    this.rollingBuffer = "";
    return true;
  }
  // Accept the one-time "Bypass Permissions mode" gate by moving the selection
  // to "2. Yes, I accept" and confirming, instead of the blind Enter that would
  // accept its "1. No, exit" default and quit claude. One-shot (bypassHandled);
  // returns true once it has driven the menu so the caller treats it as the
  // unblock action for this tick. Like the trust handler it clears the rolling
  // buffer afterward so the unanchored READY_REGEX can't match the menu's own
  // `❯ ` selector glyph and fire `ready` into the still-open dialog.
  handleBypassPrompt() {
    if (this.exited || this.bypassHandled) return false;
    if (!BYPASS_PROMPT_REGEX.test(this.rollingBuffer)) return false;
    this.bypassHandled = true;
    try {
      this.ptyProcess?.write(ARROW_DOWN);
      setTimeout(() => {
        if (this.exited) return;
        try {
          this.ptyProcess?.write("\r");
        } catch {
        }
      }, SEND_ENTER_DELAY_MS);
    } catch {
      return false;
    }
    this.rollingBuffer = "";
    this.emit("bypass-accepted");
    return true;
  }
  // The trust dialog without acceptWorkspaceTrust. Enter accepts whatever the
  // selector is on, which is "Yes, I trust this folder" in an ordinary folder
  // and "No, exit" in the home and temp dirs (claude 2.1.26x+). Pressing Enter
  // on "No" quits claude and the caller only ever sees `tui_exited`, so name
  // the failure instead and leave the dialog alone: trusting a folder is the
  // user's call. Until a paint shows where the selector sits, wait - the
  // blind-tap loop is still the fallback for a reworded dialog.
  answerTrustWithoutOptIn() {
    const selected = latestTrustSelection(this.rollingBuffer);
    if (selected === null) return;
    this.trustHandled = true;
    if (selected === "no") {
      this.trustRefused = true;
      this.clearReadyTimers();
      this.emit("workspace-untrusted");
      return;
    }
    this.tryUnblockTap();
    this.emit("trust-accepted");
  }
  // A startup dialog this driver does not know, whose highlighted option quits
  // or refuses: stop, never press Enter on it, and name it (see
  // selectedRefusalOption). `requireFooter` is for the READY check, where the
  // `❯` could also be the input prompt or an old conversation line. Returns
  // whether the run was stopped.
  blockRefusingDialog(requireFooter) {
    const screen = this.startupScreen();
    const refusal = selectedRefusalOption(screen);
    if (refusal === null) return false;
    if (requireFooter && !DIALOG_FOOTER_REGEX.test(screen)) return false;
    this.trustRefused = true;
    this.clearReadyTimers();
    this.emit("startup-dialog-blocked", refusal);
    return true;
  }
  isSelectingTrust() {
    return this.trustSelection !== null && !this.trustSelection.confirmed;
  }
  beginTrustSelection(dialog) {
    this.trustSelection = {
      dialog,
      text: "",
      downs: 0,
      awaitingRepaint: false,
      repaintTimer: null,
      confirmTimer: null,
      confirmed: false
    };
    this.observeTrustSelection(this.rollingBuffer);
  }
  // An add-dir dialog (see add-dir-prompt.ts) is on screen. Answer "Yes, add
  // it" when the directory it names is one the caller passed with --add-dir;
  // otherwise leave it on "No, exit" and name the failure. Until the replayed
  // screen shows the whole path, wait: addDirPromptOpen holds off the blind
  // taps and `ready` meanwhile. One dialog per directory, so this runs again
  // for each: confirming clears the rolling buffer, and the next dialog paints
  // its heading afresh.
  answerAddDirPrompt() {
    this.addDirPromptOpen = true;
    const shown = addDirPromptPaths(replayTerminalScreen(this.startupCapture));
    if (shown === null) return;
    if (!isGrantedAddDir(shown, this.grantedAddDirs, this.options.cwd)) {
      this.trustRefused = true;
      this.clearReadyTimers();
      this.emit("add-dir-untrusted", shown[0]);
      return;
    }
    this.beginTrustSelection("add-dir");
  }
  // Feed trust-dialog output to the selection (acceptWorkspaceTrust only). A
  // chunk carrying the `❯` selector is the repaint a pending Down waited for.
  observeTrustSelection(text) {
    const selection = this.trustSelection;
    if (!selection || selection.confirmed) return;
    selection.text = (selection.text + text).slice(-ROLLING_BUFFER_CAP);
    if (selection.awaitingRepaint && text.includes("\u276F")) {
      selection.awaitingRepaint = false;
      if (selection.repaintTimer) clearTimeout(selection.repaintTimer);
      selection.repaintTimer = null;
    }
    this.advanceTrustSelection();
  }
  // Move the selector toward "Yes, I trust this folder" and confirm it once it
  // has held. Never writes Enter while the latest paint shows "No, exit".
  advanceTrustSelection() {
    const selection = this.trustSelection;
    if (!selection || selection.confirmed || selection.awaitingRepaint || this.exited) return;
    const selected = latestTrustSelection(selection.text, selection.dialog);
    if (selected === "no") {
      if (selection.confirmTimer) clearTimeout(selection.confirmTimer);
      selection.confirmTimer = null;
      if (selection.downs >= TRUST_MAX_DOWNS) return;
      try {
        this.ptyProcess?.write(ARROW_DOWN);
      } catch {
        return;
      }
      selection.downs += 1;
      selection.awaitingRepaint = true;
      selection.repaintTimer = setTimeout(() => {
        selection.repaintTimer = null;
        selection.awaitingRepaint = false;
        this.advanceTrustSelection();
      }, TRUST_REPAINT_WAIT_MS);
    } else if (selected === "yes") {
      if (selection.confirmTimer) clearTimeout(selection.confirmTimer);
      selection.confirmTimer = setTimeout(() => {
        selection.confirmTimer = null;
        if (this.exited || selection.confirmed) return;
        if (latestTrustSelection(selection.text, selection.dialog) !== "yes") return;
        try {
          this.ptyProcess?.write("\r");
        } catch {
          return;
        }
        selection.confirmed = true;
        this.rollingBuffer = "";
        if (selection.dialog === "add-dir") {
          this.addDirPromptOpen = false;
          this.emit("add-dir-accepted");
        } else {
          this.emit("trust-accepted");
        }
      }, TRUST_CONFIRM_QUIET_MS);
    }
  }
  clearTrustSelectionTimers() {
    const selection = this.trustSelection;
    if (!selection) return;
    if (selection.repaintTimer) clearTimeout(selection.repaintTimer);
    if (selection.confirmTimer) clearTimeout(selection.confirmTimer);
    selection.repaintTimer = null;
    selection.confirmTimer = null;
  }
  clearReadyTimers() {
    if (this.tapTimer) {
      clearInterval(this.tapTimer);
      this.tapTimer = null;
    }
    if (this.readyTimeoutTimer) {
      clearTimeout(this.readyTimeoutTimer);
      this.readyTimeoutTimer = null;
    }
  }
  // Wake everything waiting on evidence that claude read what we typed.
  notifyPaint() {
    if (this.paintWaiters.length === 0) return;
    const waiters = this.paintWaiters;
    this.paintWaiters = [];
    for (const resolve2 of waiters) resolve2();
  }
  // Resolves on the next PTY output chunk, or after `timeoutMs`, or at once if
  // the PTY is already gone. claude repaints its input editor as it consumes
  // typed input, so a paint after a write is our only proof the bytes left the
  // PTY input queue - which is what send() paces on. The timeout is what keeps
  // a screen that goes silent from stalling the prompt forever. Resolves true
  // for a paint (or an exit), false when the timeout ran out first.
  waitForPaint(timeoutMs) {
    if (this.exited) return Promise.resolve(true);
    return new Promise((resolve2) => {
      let settled = false;
      const done = (painted) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        const at = this.paintWaiters.indexOf(onPaint);
        if (at >= 0) this.paintWaiters.splice(at, 1);
        resolve2(painted);
      };
      const onPaint = () => done(true);
      const timer = setTimeout(() => done(false), timeoutMs);
      this.paintWaiters.push(onPaint);
    });
  }
  // Resolves once the screen has been quiet for PROMPT_SETTLE_QUIET_MS, once
  // PROMPT_SETTLE_MAX_MS has passed, or once the PTY exits.
  async waitForQuietScreen() {
    const deadline = Date.now() + PROMPT_SETTLE_MAX_MS;
    for (; ; ) {
      const now = Date.now();
      const quietFor = now - this.lastDataAt;
      if (this.exited || quietFor >= PROMPT_SETTLE_QUIET_MS || now >= deadline) return;
      await new Promise(
        (resolve2) => setTimeout(resolve2, Math.min(PROMPT_SETTLE_QUIET_MS - quietFor, deadline - now))
      );
    }
  }
  // Resolves once the whole prompt body has been typed and the Enter taps are
  // scheduled. Callers must await it before pressing Enter themselves, or a
  // tap could submit a half-typed prompt.
  async send(text) {
    const ptyProcess = this.ptyProcess;
    if (!ptyProcess) {
      throw new Error("TuiDriver.send() called before start()");
    }
    if (this.exited) return;
    await this.waitForQuietScreen();
    if (this.exited) return;
    this.inputTyped = true;
    const chunks = chunkPromptForPty(expandPromptTabs(text));
    let undrained = 0;
    let stallWaitSpent = false;
    for (let i = 0; i < chunks.length; i += 1) {
      ptyProcess.write(chunks[i]);
      if (i === chunks.length - 1) break;
      undrained += 1;
      const holdForStall = undrained >= PROMPT_MAX_UNDRAINED_CHUNKS && !stallWaitSpent;
      const painted = await this.waitForPaint(
        holdForStall ? PROMPT_STALL_DRAIN_TIMEOUT_MS : PROMPT_CHUNK_DRAIN_TIMEOUT_MS
      );
      if (this.exited) return;
      if (painted) undrained = 0;
      else if (holdForStall) stallWaitSpent = true;
      await new Promise((resolve2) => setTimeout(resolve2, PROMPT_CHUNK_INTERVAL_MS));
      if (this.exited) return;
    }
    const sendEnter = () => {
      if (this.exited) return;
      try {
        this.ptyProcess?.write("\r");
      } catch {
      }
    };
    for (let tap = 0; tap <= SUBMIT_ENTER_RETRIES; tap += 1) {
      setTimeout(sendEnter, SEND_ENTER_DELAY_MS + tap * SUBMIT_ENTER_RETRY_INTERVAL_MS);
    }
  }
  // Re-press Enter only (never re-type the prompt body). send()'s burst of
  // taps all land within the first ~3s; if claude's editor was still settling
  // MCP/plugin init then (morning cue contention can push that to 10-40s),
  // the parked prompt is never submitted and no turn ever starts. The run-mode
  // flow drives this on an interval until the first transcript byte lands,
  // spreading submit attempts across the whole first-byte budget. Pressing
  // Enter on an already-submitted (empty) input is a no-op, so a resubmit that
  // races a successful turn is harmless. Re-typing the text is deliberately
  // NOT done here: it would risk a double prompt if the original DID submit.
  resubmit() {
    if (!this.ptyProcess || this.exited) return;
    try {
      this.ptyProcess.write("\r");
    } catch {
    }
  }
  // Last `maxBytes` of the ANSI-stripped rolling screen buffer. Used by the
  // run-mode flow to dump what was on screen at a first_byte_timeout or an
  // idle timeout (an MCP-connecting banner, a permission prompt, a modal, or
  // un-submitted prompt text) so the failure is diagnosable from stderr alone.
  getScreenTail(maxBytes = 2048) {
    return this.rollingBuffer.slice(-maxBytes);
  }
  // The startup screen replayed onto a grid while claude has not reached its
  // input prompt, else the ANSI-stripped rolling buffer. The grid keeps the
  // spaces and rows the stripped buffer loses.
  startupScreen() {
    return !this.readyEmitted && this.startupCapture.length > 0 ? replayTerminalScreen(this.startupCapture) : this.rollingBuffer;
  }
  /**
   * The last screen as a person reads it, for a failure report that leaves the
   * process: its final rows, blank runs collapsed. Startup failures (the ones
   * a dialog causes) get the replayed grid, so a dialog reads as it was drawn.
   */
  getFailureScreen() {
    const rows = [];
    for (const row of this.startupScreen().split("\n")) {
      const trimmed = row.trimEnd();
      if (trimmed === "" && (rows.length === 0 || rows[rows.length - 1] === "")) continue;
      rows.push(trimmed);
    }
    while (rows.length > 0 && rows[rows.length - 1] === "") rows.pop();
    return rows.slice(-FAILURE_SCREEN_MAX_ROWS).join("\n");
  }
  // Full raw PTY stream captured since start(). Empty unless options.captureScreen
  // was set. statusMode parses the /usage panel from this so cursor-addressed
  // (newline-free) panels are not lost to the `\n`-delimited 'line' stream.
  //
  // Deliberately an ACCUMULATOR with no reset, and statusMode's /usage retry
  // depends on that. A re-sent /usage appends a second panel rather than
  // replacing the first, and parseUsage anchors on the LAST opening section
  // header (see sliceToFinalPanel), so the newest panel is what gets read.
  // Clearing between attempts would look tidier and would break the case where
  // claude repaints differentially - only the changed cells arrive, carrying no
  // fresh section header, so a cleared buffer holds anchorless fragments that
  // parse to null. Keep the history; let the parser pick the end.
  getScreenCapture() {
    return this.screenCapture;
  }
  // `discardTypedInput`: the caller knows the typed prompt was never submitted.
  // Typing `/quit` would append to it in the editor and the Enter would send
  // "<prompt>/quit" to the model, so the TUI is signalled instead.
  async quit(options = {}) {
    if (!this.ptyProcess || this.exited) return;
    try {
      if (options.discardTypedInput && this.inputTyped) {
        killPty(this.ptyProcess, "SIGTERM");
      } else {
        this.ptyProcess.write("/quit\r");
      }
    } catch {
    }
    await new Promise((resolve2) => {
      if (this.exited) {
        resolve2();
        return;
      }
      let settled = false;
      const onExit = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve2();
      };
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        this.off("exit", onExit);
        try {
          if (this.ptyProcess) killPty(this.ptyProcess, "SIGTERM");
        } catch {
        }
        resolve2();
      }, QUIT_GRACE_MS);
      this.once("exit", onExit);
    });
  }
  // SIGTERM lets claude shut down its MCP servers; SIGKILL is the hard stop.
  kill(signal = "SIGKILL") {
    if (!this.ptyProcess || this.exited) return;
    try {
      killPty(this.ptyProcess, signal);
    } catch {
    }
  }
  handleData(data) {
    if (this.exited) return;
    this.lastDataAt = Date.now();
    this.notifyPaint();
    if (this.options.captureScreen) {
      this.screenCapture += data;
    }
    if (!this.readyEmitted) {
      this.startupCapture += data;
      if (this.startupCapture.length > STARTUP_CAPTURE_CAP) {
        this.startupCapture = this.startupCapture.slice(-STARTUP_CAPTURE_CAP);
      }
    }
    const stripped = stripAnsiCodes(data);
    if (stripped.length === 0) return;
    this.rollingBuffer += stripped;
    if (this.rollingBuffer.length > ROLLING_BUFFER_CAP) {
      this.rollingBuffer = this.rollingBuffer.slice(-ROLLING_BUFFER_CAP);
    }
    if (!this.apiBillingEmitted && !this.inputTyped && showsApiUsageBilling(this.rollingBuffer)) {
      this.apiBillingEmitted = true;
      this.emit("api-billing");
    }
    this.handleBypassPrompt();
    if (this.isSelectingTrust()) {
      this.observeTrustSelection(stripped);
    } else if (!this.trustHandled && TRUST_PROMPT_REGEX.test(this.rollingBuffer)) {
      if (this.options.acceptWorkspaceTrust) {
        this.trustHandled = true;
        this.beginTrustSelection("workspace");
      } else {
        this.answerTrustWithoutOptIn();
      }
    } else if (!this.readyEmitted && !this.trustRefused && ADD_DIR_PROMPT_REGEX.test(this.rollingBuffer)) {
      this.answerAddDirPrompt();
    }
    if (!this.readyEmitted && !this.trustRefused && !this.addDirPromptOpen && !this.isSelectingTrust() && READY_REGEX.test(this.rollingBuffer) && !this.blockRefusingDialog(true)) {
      this.readyEmitted = true;
      this.startupCapture = "";
      this.clearReadyTimers();
      this.emit("ready");
    }
    this.lineBuffer += stripped;
    let nlIndex = this.lineBuffer.indexOf("\n");
    while (nlIndex >= 0) {
      const line = this.lineBuffer.slice(0, nlIndex);
      this.lineBuffer = this.lineBuffer.slice(nlIndex + 1);
      this.emit("line", line);
      if (!this.limitEmitted && LIMIT_REGEX.test(line)) {
        this.limitEmitted = true;
        this.emit("limit-hit", line);
      }
      nlIndex = this.lineBuffer.indexOf("\n");
    }
  }
  handleExit(exitCode) {
    if (this.exited) return;
    this.exited = true;
    this.notifyPaint();
    this.clearReadyTimers();
    this.clearTrustSelectionTimers();
    if (this.lineBuffer.length > 0) {
      const tail = this.lineBuffer;
      this.lineBuffer = "";
      this.emit("line", tail);
    }
    this.onDataDisposable?.dispose();
    this.onExitDisposable?.dispose();
    this.onDataDisposable = null;
    this.onExitDisposable = null;
    this.emit("exit", exitCode);
  }
};

// src/maestro-p/open-tool-calls.ts
var USER_BLOCKING_TOOLS = /* @__PURE__ */ new Set(["AskUserQuestion"]);
var OpenToolCalls = class {
  constructor() {
    this.open = /* @__PURE__ */ new Map();
  }
  /** Record every tool_use block of an assistant message. */
  noteAssistant(message) {
    for (const block of contentBlocks(message)) {
      if (block.type === "tool_use" && typeof block.id === "string") {
        this.open.set(block.id, typeof block.name === "string" ? block.name : "");
      }
    }
  }
  /** Close every call a tool_result row answers. */
  noteToolResult(message) {
    for (const block of contentBlocks(message)) {
      if (block.type === "tool_result" && typeof block.tool_use_id === "string") {
        this.open.delete(block.tool_use_id);
      }
    }
  }
  /**
   * True when a tool call is open and none of the open calls can be waiting on
   * the user. `permissionsBypassed` comes from {@link skipsPermissionPrompts}.
   */
  runningUnattended(permissionsBypassed) {
    if (!permissionsBypassed || this.open.size === 0) return false;
    for (const name of this.open.values()) {
      if (USER_BLOCKING_TOOLS.has(name)) return false;
    }
    return true;
  }
};
function skipsPermissionPrompts(claudeArgs) {
  for (let i = 0; i < claudeArgs.length; i += 1) {
    const arg = claudeArgs[i];
    if (arg === "--dangerously-skip-permissions") return true;
    if (arg === "--permission-mode=bypassPermissions") return true;
    if (arg === "--permission-mode" && claudeArgs[i + 1] === "bypassPermissions") return true;
  }
  return false;
}
function withPermissionBypass(claudeArgs) {
  const args = [...claudeArgs];
  if (skipsPermissionPrompts(args)) return args;
  if (args.some((arg) => arg === "--permission-mode" || arg.startsWith("--permission-mode="))) {
    return args;
  }
  args.push("--dangerously-skip-permissions");
  return args;
}
function contentBlocks(message) {
  if (!message || typeof message !== "object") return [];
  const content = message.content;
  if (!Array.isArray(content)) return [];
  return content.filter((b) => !!b && typeof b === "object");
}

// src/shared/claudeCostTracker.ts
var fs5 = __toESM(require("fs"));

// src/shared/agentConstants.ts
var EXTENDED_1M_CONTEXT_WINDOW = 1e6;
function getModelContextWindowOverride(model) {
  return model && /\[1m\]/i.test(model) ? EXTENDED_1M_CONTEXT_WINDOW : null;
}

// src/shared/modelPricing.ts
var TOKENS_PER_MILLION = 1e6;
var CACHE_READ_MULTIPLIER = 0.1;
var CACHE_CREATION_MULTIPLIER = 1.25;
function round6(n) {
  return Math.round(n * 1e6) / 1e6;
}
function tier(inputPerMillion, outputPerMillion) {
  return {
    INPUT_PER_MILLION: inputPerMillion,
    OUTPUT_PER_MILLION: outputPerMillion,
    CACHE_READ_PER_MILLION: round6(inputPerMillion * CACHE_READ_MULTIPLIER),
    CACHE_CREATION_PER_MILLION: round6(inputPerMillion * CACHE_CREATION_MULTIPLIER)
  };
}
var FABLE_PRICING = tier(10, 50);
var OPUS_PRICING = tier(5, 25);
var OPUS_LEGACY_PRICING = tier(15, 75);
var SONNET_PRICING = tier(3, 15);
var HAIKU_PRICING = tier(1, 5);
var HAIKU_35_PRICING = tier(0.8, 4);
var HAIKU_3_PRICING = tier(0.25, 1.25);
function openAiTier(inputPerMillion, outputPerMillion) {
  return {
    INPUT_PER_MILLION: inputPerMillion,
    OUTPUT_PER_MILLION: outputPerMillion,
    CACHE_READ_PER_MILLION: round6(inputPerMillion * CACHE_READ_MULTIPLIER),
    CACHE_CREATION_PER_MILLION: 0,
    CACHE_READ_SUBSET_OF_INPUT: true
  };
}
var GPT5_PRICING = openAiTier(1.25, 10);
var GPT5_MINI_PRICING = openAiTier(0.25, 2);
var GPT5_NANO_PRICING = openAiTier(0.05, 0.4);
var DEFAULT_MODEL_PRICING = SONNET_PRICING;
var MODEL_PRICING = {
  // Fable / Mythos family
  "claude-fable-5": FABLE_PRICING,
  "claude-mythos-5": FABLE_PRICING,
  "claude-mythos-preview": FABLE_PRICING,
  // Opus current tier ($5 / $25)
  "claude-opus-4-8": OPUS_PRICING,
  "claude-opus-4-7": OPUS_PRICING,
  "claude-opus-4-6": OPUS_PRICING,
  "claude-opus-4-5": OPUS_PRICING,
  // Opus legacy tier ($15 / $75)
  "claude-opus-4-1": OPUS_LEGACY_PRICING,
  "claude-opus-4-0": OPUS_LEGACY_PRICING,
  "claude-3-opus": OPUS_LEGACY_PRICING,
  // Sonnet family
  "claude-sonnet-4-6": SONNET_PRICING,
  "claude-sonnet-4-5": SONNET_PRICING,
  "claude-sonnet-4-0": SONNET_PRICING,
  // Haiku family
  "claude-haiku-4-5": HAIKU_PRICING,
  "claude-3-5-haiku": HAIKU_35_PRICING,
  "claude-3-haiku": HAIKU_3_PRICING,
  // OpenAI (Codex CLI) anchors; the family fallback in `resolveModelPricing`
  // covers the point releases.
  "gpt-5": GPT5_PRICING,
  "gpt-5-codex": GPT5_PRICING,
  "gpt-5-mini": GPT5_MINI_PRICING,
  "gpt-5-nano": GPT5_NANO_PRICING
};
function normalizeModelId(modelId) {
  return modelId.toLowerCase().replace(/\[1m\]/g, "").replace(/-\d{8}$/, "").trim();
}
function resolveModelPricing(modelId) {
  if (!modelId) return DEFAULT_MODEL_PRICING;
  const normalized = normalizeModelId(modelId);
  const exact = MODEL_PRICING[normalized];
  if (exact) return exact;
  if (normalized.startsWith("gpt-5") || normalized.includes("codex")) {
    if (normalized.includes("nano")) return GPT5_NANO_PRICING;
    if (normalized.includes("mini")) return GPT5_MINI_PRICING;
    return GPT5_PRICING;
  }
  if (normalized.includes("fable") || normalized.includes("mythos")) return FABLE_PRICING;
  if (normalized.includes("haiku")) return HAIKU_PRICING;
  if (normalized.includes("opus")) return OPUS_PRICING;
  if (normalized.includes("sonnet")) return SONNET_PRICING;
  return DEFAULT_MODEL_PRICING;
}
function calculateWithPricing(tokens, pricing = DEFAULT_MODEL_PRICING) {
  const { inputTokens, outputTokens, cacheReadTokens = 0, cacheCreationTokens = 0 } = tokens;
  const billableInput = pricing.CACHE_READ_SUBSET_OF_INPUT ? Math.max(0, inputTokens - cacheReadTokens) : inputTokens;
  return billableInput / TOKENS_PER_MILLION * pricing.INPUT_PER_MILLION + outputTokens / TOKENS_PER_MILLION * pricing.OUTPUT_PER_MILLION + cacheReadTokens / TOKENS_PER_MILLION * pricing.CACHE_READ_PER_MILLION + cacheCreationTokens / TOKENS_PER_MILLION * pricing.CACHE_CREATION_PER_MILLION;
}
function calculateModelCost(tokens, modelId) {
  return calculateWithPricing(tokens, resolveModelPricing(modelId));
}

// src/shared/claudeCostTracker.ts
var ADDITIVE_FIELDS = [
  "inputTokens",
  "outputTokens",
  "cacheReadInputTokens",
  "cacheCreationInputTokens",
  "webSearchRequests",
  "costUSD",
  "thinkingTokens"
];
function num(value) {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}
function withContextWindow(model, entry) {
  const window = getModelContextWindowOverride(model);
  return window === null ? entry : { ...entry, contextWindow: window };
}
function parseCostStateRow(entry) {
  if (!entry || typeof entry !== "object") return null;
  const row = entry;
  if (row.type !== "cost-state") return null;
  const modelUsage = {};
  const raw = row.modelUsage;
  if (raw && typeof raw === "object") {
    for (const [model, value] of Object.entries(raw)) {
      if (!value || typeof value !== "object") continue;
      const stats = value;
      const entry2 = {
        inputTokens: num(stats.inputTokens),
        outputTokens: num(stats.outputTokens),
        cacheReadInputTokens: num(stats.cacheReadInputTokens),
        cacheCreationInputTokens: num(stats.cacheCreationInputTokens),
        webSearchRequests: num(stats.webSearchRequests),
        costUSD: num(stats.costUSD)
      };
      if (typeof stats.thinkingTokens === "number") entry2.thinkingTokens = stats.thinkingTokens;
      modelUsage[model] = withContextWindow(model, entry2);
    }
  }
  return { totalCostUSD: num(row.totalCostUSD), modelUsage };
}
var TAIL_CHUNK_BYTES = 256 * 1024;
var MAX_SCAN_BYTES = 16 * 1024 * 1024;
function readLastClaudeCostState(transcriptPath) {
  let fd;
  try {
    fd = fs5.openSync(transcriptPath, "r");
  } catch {
    return void 0;
  }
  try {
    const size = fs5.fstatSync(fd).size;
    let end = size;
    let carry = "";
    while (end > 0) {
      if (size - end >= MAX_SCAN_BYTES) return void 0;
      const start = Math.max(0, end - TAIL_CHUNK_BYTES);
      const buffer = Buffer.alloc(end - start);
      fs5.readSync(fd, buffer, 0, buffer.length, start);
      const text = buffer.toString("utf-8") + carry;
      const lines = text.split("\n");
      carry = start > 0 ? lines.shift() ?? "" : "";
      for (let i = lines.length - 1; i >= 0; i -= 1) {
        const line = lines[i];
        if (!line.includes('"cost-state"')) continue;
        try {
          const state = parseCostStateRow(JSON.parse(line));
          if (state) return state;
        } catch {
        }
      }
      end = start;
    }
    if (carry.includes('"cost-state"')) {
      try {
        const state = parseCostStateRow(JSON.parse(carry));
        if (state) return state;
      } catch {
      }
    }
    return null;
  } catch {
    return void 0;
  } finally {
    fs5.closeSync(fd);
  }
}
function addToCostState(baseline, turn) {
  const modelUsage = { ...baseline?.modelUsage ?? {} };
  for (const [model, entry] of Object.entries(turn)) {
    const before = modelUsage[model];
    const sum = { ...before ?? {}, ...entry };
    for (const field of ADDITIVE_FIELDS) {
      if (!(field in entry) && !(before && field in before)) continue;
      sum[field] = num(before?.[field]) + num(entry[field]);
    }
    modelUsage[model] = sum;
  }
  const turnCost = Object.values(turn).reduce((total, entry) => total + num(entry.costUSD), 0);
  return { totalCostUSD: (baseline?.totalCostUSD ?? 0) + turnCost, modelUsage };
}

// src/maestro-p/turn-usage.ts
function count(value) {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}
function emptyUsage() {
  return {
    input_tokens: 0,
    output_tokens: 0,
    cache_creation_input_tokens: 0,
    cache_read_input_tokens: 0
  };
}
var TurnUsage = class {
  constructor() {
    this.messages = /* @__PURE__ */ new Map();
    this.anonymous = 0;
  }
  /** Record an assistant message's usage. Rows of the same message replace each other. */
  note(message) {
    if (!message || typeof message !== "object") return;
    const m = message;
    const raw = m.usage;
    if (!raw || typeof raw !== "object") return;
    const u = raw;
    const id = typeof m.id === "string" && m.id ? m.id : `anonymous-${this.anonymous++}`;
    this.messages.set(id, {
      model: typeof m.model === "string" ? m.model : "",
      usage: {
        input_tokens: count(u.input_tokens),
        output_tokens: count(u.output_tokens),
        cache_creation_input_tokens: count(u.cache_creation_input_tokens),
        cache_read_input_tokens: count(u.cache_read_input_tokens)
      }
    });
  }
  /** The turn's summed usage, the result envelope's `usage`. */
  totals() {
    const total = emptyUsage();
    for (const { usage } of this.messages.values()) {
      total.input_tokens += usage.input_tokens;
      total.output_tokens += usage.output_tokens;
      total.cache_creation_input_tokens += usage.cache_creation_input_tokens;
      total.cache_read_input_tokens += usage.cache_read_input_tokens;
    }
    return total;
  }
  /**
   * `modelUsage` priced from Maestro's rate table. A fallback for when claude
   * wrote no cost-state row (it was killed rather than quit): it covers this
   * turn's main thread only, where claude's own tracker covers the session.
   */
  estimatedModelUsage() {
    const byModel = {};
    for (const { model, usage } of this.messages.values()) {
      if (!model) continue;
      const entry = byModel[model] ??= {
        inputTokens: 0,
        outputTokens: 0,
        cacheReadInputTokens: 0,
        cacheCreationInputTokens: 0,
        webSearchRequests: 0,
        costUSD: 0
      };
      entry.inputTokens += usage.input_tokens;
      entry.outputTokens += usage.output_tokens;
      entry.cacheReadInputTokens += usage.cache_read_input_tokens;
      entry.cacheCreationInputTokens += usage.cache_creation_input_tokens;
    }
    for (const [model, entry] of Object.entries(byModel)) {
      entry.costUSD = calculateModelCost(
        {
          inputTokens: entry.inputTokens,
          outputTokens: entry.outputTokens,
          cacheReadTokens: entry.cacheReadInputTokens,
          cacheCreationTokens: entry.cacheCreationInputTokens
        },
        model
      );
      byModel[model] = withContextWindow(model, entry);
    }
    return byModel;
  }
};

// src/maestro-p/subagent-watcher.ts
var import_node_events3 = require("node:events");
var fs6 = __toESM(require("fs"));
var path4 = __toESM(require("path"));
var DEFAULT_POLL_INTERVAL_MS2 = 250;
var TRANSCRIPT_WAIT_MS = 10 * 60 * 1e3;
var META_SUFFIX = ".meta.json";
function hasBlockOfType(message, type) {
  if (!message || typeof message !== "object") return false;
  const content = message.content;
  if (!Array.isArray(content)) return false;
  return content.some((b) => b && typeof b === "object" && b.type === type);
}
var SubagentStream = class {
  constructor() {
    this.promptsSent = /* @__PURE__ */ new Set();
  }
  forward(entry, parentToolUseId) {
    if (!entry || typeof entry !== "object") return null;
    const row = entry;
    const message = row.message;
    if (!message || message.model === "<synthetic>") return null;
    if (row.type === "assistant") {
      return hasBlockOfType(message, "tool_use") ? { type: "assistant", message } : null;
    }
    if (row.type !== "user" || row.isMeta === true) return null;
    if (hasBlockOfType(message, "tool_result")) return { type: "user", message };
    if (this.promptsSent.has(parentToolUseId)) return null;
    this.promptsSent.add(parentToolUseId);
    const content = typeof message.content === "string" ? [{ type: "text", text: message.content }] : message.content;
    return { type: "user", message: { ...message, content } };
  }
};
function subagentsDir(sessionTranscriptPath2) {
  return path4.join(sessionTranscriptPath2.replace(/\.jsonl$/, ""), "subagents");
}
function readSubagentToolUseId(metaPath) {
  try {
    const meta = JSON.parse(fs6.readFileSync(metaPath, "utf-8"));
    return typeof meta.toolUseId === "string" && meta.toolUseId ? meta.toolUseId : null;
  } catch {
    return null;
  }
}
var SubagentWatcher = class extends import_node_events3.EventEmitter {
  constructor(options) {
    super();
    /** Meta files already handled, or present before this turn started. */
    this.seen = /* @__PURE__ */ new Set();
    this.tailers = [];
    this.pollTimer = null;
    this.stopped = false;
    this.dir = subagentsDir(options.sessionTranscriptPath);
    this.pollIntervalMs = options.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS2;
  }
  /**
   * Start watching. Subagents an earlier turn of a resumed session started are
   * skipped: their rows were that turn's output, not this one's.
   */
  start() {
    for (const name of this.listMetaFiles()) this.seen.add(name);
    this.schedule();
  }
  /** Newest time any subagent transcript grew, or 0 when none has. */
  getLastByteAt() {
    let latest = 0;
    for (const tailer of this.tailers) latest = Math.max(latest, tailer.getLastByteAt());
    return latest;
  }
  /** Read whatever the subagent transcripts hold right now. */
  drain() {
    for (const tailer of this.tailers) tailer.drain();
  }
  stop() {
    this.stopped = true;
    if (this.pollTimer) {
      clearTimeout(this.pollTimer);
      this.pollTimer = null;
    }
    for (const tailer of this.tailers) tailer.stop();
  }
  schedule() {
    if (this.stopped) return;
    this.pollTimer = setTimeout(() => {
      this.pollTimer = null;
      this.poll();
      this.schedule();
    }, this.pollIntervalMs);
  }
  poll() {
    for (const name of this.listMetaFiles()) {
      if (this.seen.has(name)) continue;
      const toolUseId = readSubagentToolUseId(path4.join(this.dir, name));
      if (toolUseId === null) continue;
      this.seen.add(name);
      this.follow(path4.join(this.dir, `${name.slice(0, -META_SUFFIX.length)}.jsonl`), toolUseId);
    }
  }
  follow(transcriptPath, toolUseId) {
    const tailer = new JsonlTailer({
      path: transcriptPath,
      skipExisting: false,
      existsTimeoutMs: TRANSCRIPT_WAIT_MS
    });
    tailer.on("entry", (entry) => this.emit("entry", entry, toolUseId));
    tailer.on("parse-error", (payload) => this.emit("parse-error", payload));
    this.tailers.push(tailer);
    tailer.start().catch(() => {
    });
  }
  listMetaFiles() {
    try {
      return fs6.readdirSync(this.dir).filter((name) => name.endsWith(META_SUFFIX));
    } catch {
      return [];
    }
  }
};

// src/maestro-p/init-model.ts
var fs7 = __toESM(require("fs"));
function modelAttachmentId(row) {
  if (row.type !== "attachment") return null;
  const attachment = row.attachment;
  if (!attachment || attachment.type !== "model") return null;
  const id = attachment.identity?.modelId;
  return typeof id === "string" && id ? id : null;
}
function initModelFromEntry(entry) {
  if (!entry || typeof entry !== "object") return null;
  const row = entry;
  const attached = modelAttachmentId(row);
  if (attached) return { model: attached };
  if (row.type === "assistant") {
    const model = row.message?.model;
    return { model: typeof model === "string" && model && model !== "<synthetic>" ? model : null };
  }
  if (localCommandOutput(entry) !== null) return { model: null };
  return null;
}
function lastModelAttachment(transcriptPath) {
  let text;
  try {
    text = fs7.readFileSync(transcriptPath, "utf-8");
  } catch {
    return null;
  }
  const lines = text.split("\n");
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    const line = lines[i];
    if (!line.includes('"attachment"') || !line.includes('"model"')) continue;
    try {
      const id = modelAttachmentId(JSON.parse(line));
      if (id) return id;
    } catch {
    }
  }
  return null;
}
function sameModel(a, b) {
  return normalizeModelId(a) === normalizeModelId(b);
}
function resolveInitModel(trigger, resumed) {
  if (trigger === null) return resumed;
  if (resumed !== null && sameModel(trigger, resumed)) return resumed;
  return trigger;
}

// src/maestro-p/usage-parser.ts
var RESET_SPEC_BODY = "(?:(?<month>[A-Za-z]+)\\s*(?<day>\\d{1,2})\\s*at\\s*)?(?<hour>\\d{1,2})(?::(?<minute>\\d{2}))?\\s*(?<ampm>am|pm|m)\\s*\\((?<zone>[^)]+)\\)";
var PERCENT_RE = /(\d+)%\s*used/i;
var RESETS_LINE_RE = /Resets\s*(.+?)\s*$/i;
var RESET_SPEC_RE = new RegExp(RESET_SPEC_BODY, "i");
var SESSION_HEADER_RE = /currentsession/;
var ALL_MODELS_HEADER_RE = /currentweek\(allmodels\)/;
var SECONDARY_WEEK_HEADER_RE = /currentweek\([^)]*\)/;
var SECONDARY_WEEK_LABEL_RE = /current\s*week\s*\(([^)]{1,40})\)/i;
var SONNET_LABEL_RE = /^[a-z]*nly$/;
var MONTH_INDEX = {
  jan: 0,
  feb: 1,
  mar: 2,
  apr: 3,
  may: 4,
  jun: 5,
  jul: 6,
  aug: 7,
  sep: 8,
  oct: 9,
  nov: 10,
  dec: 11
};
var SECTION_WINDOW_CAP = 8;
var NOT_LOGGED_IN_RE = /notloggedin/;
var INLINE_SCAN_LINE_COUNT = 3;
var PANEL_SEGMENT_RE = /(?=Current\s*session|Current\s*week\s*\(|Resets)/gi;
function segmentGluedPanel(stripped) {
  return stripped.replace(PANEL_SEGMENT_RE, "\n");
}
function parseUsage(raw, nowIso, configDir) {
  if (capturedAlternateScreen(raw)) {
    const fromScreen = parseUsageText(replayTerminalScreen(raw), nowIso, configDir);
    if (fromScreen) return fromScreen;
  }
  return parseUsageText(stripAnsiCodes(raw), nowIso, configDir);
}
function parseUsageText(text, nowIso, configDir) {
  const allLines = segmentGluedPanel(text).split(/\r?\n/);
  const lines = sliceToFinalPanel(allLines);
  if (lines.some((line) => NOT_LOGGED_IN_RE.test(compressedKey(line)))) {
    return {
      type: "status",
      auth_state: "unauthenticated",
      config_dir: configDir,
      session: { percent: 0, resets_at: nowIso },
      week_all_models: { percent: 0, resets_at: nowIso },
      week_sonnet_only: { percent: 0, resets_at: nowIso }
    };
  }
  const markers = findSectionMarkers(lines);
  const hasSessionHeader = markers.some((m) => m.kind === "session");
  const sessionExtract = hasSessionHeader ? extractSection(
    lines,
    markers,
    "session",
    nowIso,
    /* allowInlineScan */
    true
  ) : null;
  if (hasSessionHeader && !sessionExtract) return null;
  const allModelsExtract = extractSection(
    lines,
    markers,
    "week_all_models",
    nowIso,
    /* allowInlineScan */
    true
  );
  if (!allModelsExtract) return null;
  const secondaryWeekExtract = resolveSecondaryWeek(lines, markers, nowIso, allModelsExtract);
  return {
    type: "status",
    config_dir: configDir,
    ...sessionExtract ? { session: toWireWindow(sessionExtract) } : {},
    week_all_models: toWireWindow(allModelsExtract),
    week_sonnet_only: toWireWindow(secondaryWeekExtract)
  };
}
function toWireWindow(extract) {
  return {
    percent: extract.percent,
    ...extract.resetsAt ? { resets_at: extract.resetsAt } : {},
    ...extract.label ? { label: extract.label } : {},
    ...extract.unread ? { unread: true } : {}
  };
}
function compressedKey(line) {
  return line.replace(/\s+/g, "").toLowerCase();
}
function sliceToFinalPanel(lines) {
  let lastSessionIdx = -1;
  let lastAllModelsIdx = -1;
  for (let i = 0; i < lines.length; i++) {
    const key = compressedKey(lines[i]);
    if (SESSION_HEADER_RE.test(key)) lastSessionIdx = i;
    else if (ALL_MODELS_HEADER_RE.test(key)) lastAllModelsIdx = i;
  }
  const anchor = lastSessionIdx >= 0 ? lastSessionIdx : lastAllModelsIdx;
  return anchor <= 0 ? lines : lines.slice(anchor);
}
function findSectionMarkers(lines) {
  const markers = [];
  const claimed = /* @__PURE__ */ new Set();
  for (let i = 0; i < lines.length; i++) {
    const key = compressedKey(lines[i]);
    if (!claimed.has("session") && SESSION_HEADER_RE.test(key)) {
      markers.push({ kind: "session", startIndex: i });
      claimed.add("session");
    } else if (!claimed.has("week_all_models") && ALL_MODELS_HEADER_RE.test(key)) {
      markers.push({ kind: "week_all_models", startIndex: i });
      claimed.add("week_all_models");
    } else if (!claimed.has("week_sonnet_only") && SECONDARY_WEEK_HEADER_RE.test(key) && !ALL_MODELS_HEADER_RE.test(key)) {
      markers.push({
        kind: "week_sonnet_only",
        startIndex: i,
        label: extractSecondaryWeekLabel(lines[i])
      });
      claimed.add("week_sonnet_only");
    }
  }
  return markers;
}
function extractSecondaryWeekLabel(line) {
  const m = line.match(SECONDARY_WEEK_LABEL_RE);
  if (!m) return void 0;
  const label = m[1].replace(/\s+/g, " ").trim();
  if (!label || !/[a-z]/i.test(label)) return void 0;
  if (SONNET_LABEL_RE.test(compressedKey(label))) return "Sonnet only";
  return label;
}
function getSectionWindow(lines, markers, kind) {
  const idx = markers.findIndex((m) => m.kind === kind);
  if (idx === -1) return null;
  const start = markers[idx].startIndex;
  const nextStart = idx + 1 < markers.length ? markers[idx + 1].startIndex : lines.length;
  const end = Math.min(nextStart, start + SECTION_WINDOW_CAP);
  return lines.slice(start, end);
}
function extractSection(lines, markers, kind, nowIso, allowInlineScan) {
  const windowLines = getSectionWindow(lines, markers, kind);
  if (!windowLines) return null;
  const percent = findPercent(windowLines);
  if (percent === null) return null;
  let resetsAt = findResetsAt(windowLines, nowIso);
  if (!resetsAt && allowInlineScan) {
    resetsAt = inlineScanResetsAt(windowLines, nowIso);
  }
  const label = markers.find((m) => m.kind === kind)?.label;
  return { percent, ...resetsAt ? { resetsAt } : {}, ...label ? { label } : {} };
}
function findPercent(windowLines) {
  for (const line of windowLines) {
    const m = line.match(PERCENT_RE);
    if (m) {
      const n = parseInt(m[1], 10);
      if (!Number.isNaN(n)) return n;
    }
  }
  return null;
}
function findResetsAt(windowLines, nowIso) {
  for (const line of windowLines) {
    const m = line.match(RESETS_LINE_RE);
    if (m) {
      const iso = parseResetSpec(m[1], nowIso);
      if (iso) return iso;
    }
  }
  return null;
}
function inlineScanResetsAt(windowLines, nowIso) {
  for (const line of windowLines.slice(0, INLINE_SCAN_LINE_COUNT)) {
    const iso = parseResetSpec(line, nowIso);
    if (iso) return iso;
  }
  return null;
}
function resolveSecondaryWeek(lines, markers, nowIso, allModels) {
  const secondary = extractSection(lines, markers, "week_sonnet_only", nowIso, false);
  if (secondary) {
    return secondary.resetsAt ? secondary : { ...secondary, resetsAt: allModels.resetsAt };
  }
  return {
    percent: 0,
    ...allModels.resetsAt ? { resetsAt: allModels.resetsAt } : {},
    unread: true
  };
}
function parseResetSpec(text, nowIso) {
  const m = text.match(RESET_SPEC_RE);
  if (!m || !m.groups) return null;
  const groups = m.groups;
  return resolveResetToIsoUtc(groups, nowIso);
}
function resolveResetToIsoUtc(groups, nowIso) {
  const hour24 = to24Hour(groups.hour, groups.ampm);
  if (hour24 === null) return null;
  const minute = groups.minute ? parseInt(groups.minute, 10) : 0;
  if (Number.isNaN(minute)) return null;
  const nowDate = new Date(nowIso);
  if (Number.isNaN(nowDate.getTime())) return null;
  const zone = groups.zone.trim();
  let today;
  try {
    today = dateInZone(nowDate, zone);
  } catch {
    return null;
  }
  if (groups.month && groups.day) {
    const monthIndex = MONTH_INDEX[groups.month.toLowerCase().slice(0, 3)];
    if (monthIndex === void 0) return null;
    const day = parseInt(groups.day, 10);
    if (Number.isNaN(day)) return null;
    let candidate2 = wallClockInZoneToUtc(today.year, monthIndex + 1, day, hour24, minute, zone);
    if (!candidate2) return null;
    if (candidate2.getTime() <= nowDate.getTime()) {
      candidate2 = wallClockInZoneToUtc(today.year + 1, monthIndex + 1, day, hour24, minute, zone);
      if (!candidate2) return null;
    }
    return candidate2.toISOString();
  }
  const candidate = wallClockInZoneToUtc(today.year, today.month, today.day, hour24, minute, zone);
  if (!candidate) return null;
  if (candidate.getTime() <= nowDate.getTime()) {
    const next = new Date(candidate.getTime() + 24 * 60 * 60 * 1e3);
    return next.toISOString();
  }
  return candidate.toISOString();
}
function to24Hour(hourStr, ampm) {
  const h = parseInt(hourStr, 10);
  if (Number.isNaN(h) || h < 1 || h > 12) return null;
  const token = ampm.toLowerCase();
  const isPm = token === "pm" || token === "m";
  if (isPm) return h === 12 ? 12 : h + 12;
  return h === 12 ? 0 : h;
}
function dateInZone(date, zone) {
  const fmt = new Intl.DateTimeFormat("en-US", {
    timeZone: zone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  });
  const parts = partsRecord(fmt.formatToParts(date));
  return {
    year: parseInt(parts.year, 10),
    month: parseInt(parts.month, 10),
    day: parseInt(parts.day, 10)
  };
}
function wallClockInZoneToUtc(year, month, day, hour, minute, zone) {
  const guessMs = Date.UTC(year, month - 1, day, hour, minute);
  let parts;
  try {
    const fmt = new Intl.DateTimeFormat("en-US", {
      timeZone: zone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hour12: false
    });
    parts = partsRecord(fmt.formatToParts(new Date(guessMs)));
  } catch {
    return null;
  }
  let h = parseInt(parts.hour, 10);
  if (h === 24) h = 0;
  const seenMs = Date.UTC(
    parseInt(parts.year, 10),
    parseInt(parts.month, 10) - 1,
    parseInt(parts.day, 10),
    h,
    parseInt(parts.minute, 10),
    parseInt(parts.second, 10)
  );
  return new Date(guessMs + (guessMs - seenMs));
}
function partsRecord(parts) {
  const out = {};
  for (const p of parts) {
    if (p.type !== "literal") out[p.type] = p.value;
  }
  return out;
}

// src/maestro-p/package-info.ts
var VERSION = true ? "1.0.4" : "0.0.0-dev";

// src/maestro-p/index.ts
var WATCHDOG_INTERVAL_MS = 1e3;
var OPEN_TOOL_SILENCE_CEILING_MS = 60 * 60 * 1e3;
var RESUBMIT_INTERVAL_MS = 8e3;
var END_TURN_GRACE_MS = 600;
var STATUS_INITIAL_WAIT_MS = 1500;
var STATUS_QUIET_DEBOUNCE_MS = 800;
var STATUS_DEBOUNCE_POLL_MS = 100;
var STATUS_RETRY_DEADLINE_MS = 25e3;
var STATUS_RETRY_INITIAL_DELAY_MS = 800;
var STATUS_RETRY_MAX_DELAY_MS = 1600;
var STATUS_ATTEMPT_COST_MS = STATUS_INITIAL_WAIT_MS + STATUS_QUIET_DEBOUNCE_MS + 100;
var DISCOVERY_TIMEOUT_FLOOR_MS = 1e4;
var program2 = new Command();
program2.name("maestro-p").description(
  [
    "Wrap Claude Code so callers see `claude -p` semantics while the underlying",
    "session runs through the interactive TUI, on the Claude login it is signed in with.",
    "",
    "Argument handling:",
    "  - Prompt-input flags (consumed): -p, --print, --prompt",
    "  - maestro-p flags (consumed):    --status, --stream-thinking, --max-wait, --first-byte-timeout, --ready-timeout, --help, --version",
    "  - Stripped (dropped with warning): --output-format, --input-format, --verbose",
    "  - Permissions: --dangerously-skip-permissions is added, as `claude -p` never stops on a",
    "    permission prompt; an explicit --permission-mode (e.g. plan, for read-only) is kept.",
    "  - Everything else is forwarded verbatim to the spawned `claude` TUI.",
    "",
    "Environment:",
    "  MAESTRO_CLAUDE_BIN  Path to the claude binary (defaults to `claude` on PATH).",
    "  CLAUDE_CONFIG_DIR   Claude config directory (defaults to ~/.claude); inherited by the TUI."
  ].join("\n")
).version(VERSION, "-v, --version", "Print the maestro-p version and exit").helpOption("-h, --help", "Show this help and exit").allowUnknownOption(true).allowExcessArguments(true);
program2.parse(process.argv);
function resolveConfigDir() {
  const envDir = process.env.CLAUDE_CONFIG_DIR;
  if (envDir && envDir.length > 0) return envDir;
  return path5.join(os3.homedir(), ".claude");
}
function isMaestroPSelfPath(p) {
  const base = p.replace(/\\/g, "/").split("/").pop() || p;
  return base === "maestro-p" || base === "maestro-p.js" || base === "maestro-p.exe";
}
function resolveBinPath() {
  const envBin = process.env.MAESTRO_CLAUDE_BIN;
  if (envBin && envBin.length > 0 && !isMaestroPSelfPath(envBin)) {
    return envBin;
  }
  return "claude";
}
function acceptsWorkspaceTrust() {
  return process.env.MAESTRO_P_ACCEPT_WORKSPACE_TRUST === "1";
}
function workspaceUntrustedHint(cwd) {
  return `maestro-p: claude has not been trusted to work in ${cwd}, and its folder-trust prompt defaults to "No, exit" there. Open claude in that folder once and choose "Yes, I trust this folder", or set MAESTRO_P_ACCEPT_WORKSPACE_TRUST=1 to have maestro-p accept it. Failing with workspace_untrusted.
`;
}
function addDirUntrustedHint(dir) {
  return `maestro-p: claude asked to add the directory ${dir}, which was not passed with --add-dir, and its prompt defaults to "No, exit". Pass it with --add-dir, or remove it from claude's additionalDirectories settings. Failing with add_dir_untrusted.
`;
}
function waitForEvent(emitter, event) {
  return new Promise((resolve2) => emitter.once(event, () => resolve2()));
}
function hasToolResultBlock(message) {
  return hasBlockOfType(message, "tool_result");
}
async function runMode(args) {
  if (!args.prompt || args.prompt.length === 0) {
    process.stderr.write(
      "maestro-p: no prompt provided. Use a positional argument, -p/--prompt, or pipe a prompt on stdin.\n"
    );
    process.exit(1);
  }
  let prompt = args.prompt;
  const tempImagePaths = [];
  if (args.streamJsonInput) {
    const translated = translateStreamJsonInput(args.prompt);
    if (translated) {
      prompt = translated.prompt;
      tempImagePaths.push(...translated.imagePaths);
    } else {
      process.stderr.write(
        "maestro-p: --input-format stream-json was set but stdin was not a valid Claude stream-json envelope; treating it as a plain-text prompt.\n"
      );
    }
  }
  if (prompt.includes("	")) {
    process.stderr.write(
      `maestro-p: warning: the prompt contains tab characters; claude's TUI input cannot hold a literal tab, so each one is sent as ${PROMPT_TAB_SPACES} spaces.
`
    );
  }
  const cwd = process.cwd();
  const configDir = resolveConfigDir();
  const binPath = resolveBinPath();
  const emitter = new JsonEmitter();
  const startMs = Date.now();
  if (args.resumeSessionId) {
    const transcriptPath = sessionTranscriptPath(configDir, cwd, args.resumeSessionId);
    if (!fs8.existsSync(transcriptPath)) {
      const message = noConversationFoundMessage(args.resumeSessionId);
      process.stderr.write(`maestro-p: ${message} (no transcript at ${transcriptPath})
`);
      emitter.emitInit({ sessionId: args.resumeSessionId, model: null, cwd });
      emitter.emitResult({
        sessionId: args.resumeSessionId,
        durationMs: Date.now() - startMs,
        isError: true,
        error: message
      });
      cleanupStreamJsonImages(tempImagePaths);
      process.stdout.write("", () => process.exit(9));
      return new Promise(() => void 0);
    }
  }
  let passThroughArgs = withPermissionBypass(args.passThroughArgs);
  let resumeSessionId = args.resumeSessionId;
  if (!resumeSessionId && passThroughArgs.some((a) => a === "--continue" || a === "-c")) {
    const latest = await findLatestSessionId(configDir, cwd);
    if (!latest) {
      process.stderr.write(
        `maestro-p: --continue found no earlier conversation for ${cwd}. Failing with no_conversation.
`
      );
      emitter.emitInit({ sessionId: "", model: null, cwd });
      emitter.emitResult({
        sessionId: "",
        durationMs: Date.now() - startMs,
        isError: true,
        error: "no_conversation"
      });
      process.stdout.write("", () => process.exit(1));
      return new Promise(() => void 0);
    }
    resumeSessionId = latest;
    passThroughArgs = passThroughArgs.filter((a) => a !== "--continue" && a !== "-c");
    passThroughArgs.push("--resume", latest);
  }
  let freshSessionId = null;
  if (!resumeSessionId) {
    freshSessionId = (0, import_node_crypto.randomUUID)();
    passThroughArgs.push("--session-id", freshSessionId);
  }
  const childEnv = buildChildEnv();
  const driver = new TuiDriver({
    binPath,
    args: passThroughArgs,
    cwd,
    env: childEnv,
    acceptWorkspaceTrust: acceptsWorkspaceTrust(),
    readyTimeoutMs: args.readyTimeoutSeconds * 1e3
  });
  driver.on("api-billing", () => {
    const diagnosis = diagnoseApiUsageBilling(childEnv, configDir);
    if (diagnosis.expected) return;
    process.stderr.write(
      `maestro-p: warning: ${diagnosis.reason} This turn is billed as per-token API credit, not plan quota.
`
    );
  });
  if (args.streamThinking) {
    driver.on("line", (line) => {
      process.stderr.write(`${line}
`);
    });
  }
  let tailer = null;
  let rotatedTailer = null;
  let resolvedSessionId = resumeSessionId ?? "";
  let initEmitted = false;
  let finalized = false;
  let watchdogTimer = null;
  let graceTimer = null;
  let firstByteTimer = null;
  let resubmitTimer = null;
  let firstEntrySeen = false;
  let promptEchoChecked = false;
  const openToolCalls = new OpenToolCalls();
  const permissionsBypassed = skipsPermissionPrompts(passThroughArgs);
  const slashCommandPrompt = isSlashCommandPrompt(prompt);
  let limitHit = false;
  const reply = new ReplyText();
  const turnUsage = new TurnUsage();
  let costState = null;
  let costBaseline = null;
  let subagents = null;
  let initSessionId = null;
  let resumedModel = null;
  const pendingEntries = [];
  const cleanupTimers = () => {
    if (watchdogTimer) {
      clearInterval(watchdogTimer);
      watchdogTimer = null;
    }
    if (graceTimer) {
      clearTimeout(graceTimer);
      graceTimer = null;
    }
    if (firstByteTimer) {
      clearTimeout(firstByteTimer);
      firstByteTimer = null;
    }
    if (resubmitTimer) {
      clearInterval(resubmitTimer);
      resubmitTimer = null;
    }
  };
  const markFirstEntrySeen = () => {
    if (firstEntrySeen) return;
    firstEntrySeen = true;
    if (firstByteTimer) {
      clearTimeout(firstByteTimer);
      firstByteTimer = null;
    }
    if (resubmitTimer) {
      clearInterval(resubmitTimer);
      resubmitTimer = null;
    }
  };
  const startResubmitLoop = () => {
    if (resubmitTimer) return;
    let lastScreen = null;
    resubmitTimer = setInterval(() => {
      if (finalized || firstEntrySeen) {
        if (resubmitTimer) {
          clearInterval(resubmitTimer);
          resubmitTimer = null;
        }
        return;
      }
      if (lastScreen !== null && driver.getScreenTail() !== lastScreen) {
        if (resubmitTimer) {
          clearInterval(resubmitTimer);
          resubmitTimer = null;
        }
        return;
      }
      driver.resubmit();
      lastScreen = driver.getScreenTail();
    }, RESUBMIT_INTERVAL_MS);
  };
  const finalize = (options) => {
    if (finalized) return;
    finalized = true;
    cleanupTimers();
    const exitCode = limitHit && !options.stopped ? 2 : options.exitCode;
    const stopTailers = () => {
      tailer?.stop();
      rotatedTailer?.stop();
      subagents?.stop();
    };
    const emitFinalResult = () => {
      cleanupStreamJsonImages(tempImagePaths);
      if (!initEmitted) emitInitNow();
      const errorIsLimit = limitHit && !options.isError;
      const finalIsError = options.isError || limitHit;
      const finalError = options.error ?? (errorIsLimit ? "limit" : void 0);
      const resultOpts = {
        sessionId: resolvedSessionId,
        durationMs: Date.now() - startMs,
        isError: finalIsError
      };
      if (finalError !== void 0) resultOpts.error = finalError;
      if (options.isError && options.screen) resultOpts.lastScreen = options.screen;
      if (!options.isError || errorIsLimit) {
        resultOpts.result = reply.text;
        resultOpts.usage = turnUsage.totals();
      }
      const estimate = turnUsage.estimatedModelUsage();
      const reported = costState ?? (Object.keys(estimate).length > 0 ? addToCostState(costBaseline, estimate) : null);
      if (reported && Object.keys(reported.modelUsage).length > 0) {
        resultOpts.modelUsage = reported.modelUsage;
        resultOpts.totalCostUsd = reported.totalCostUSD;
      }
      try {
        emitter.emitResult(resultOpts);
      } catch (err) {
        process.stderr.write(
          `maestro-p: failed to emit result envelope: ${err.message}
`
        );
      }
    };
    const exitAfterStdout = () => {
      setTimeout(() => process.exit(exitCode), 1e3);
      process.stdout.write("", () => process.exit(exitCode));
    };
    const quitOptions = { discardTypedInput: !firstEntrySeen };
    if (options.stopped) {
      stopTailers();
      emitFinalResult();
      void driver.quit(quitOptions).catch(() => {
      }).finally(exitAfterStdout);
      return;
    }
    void driver.quit(quitOptions).catch(() => {
    }).finally(() => {
      try {
        tailer?.drain();
        subagents?.drain();
      } catch (err) {
        process.stderr.write(
          `maestro-p: could not read claude's final transcript rows: ${err.message}
`
        );
      }
      stopTailers();
      emitFinalResult();
      exitAfterStdout();
    });
  };
  const markLimitHit = () => {
    if (limitHit) return;
    limitHit = true;
    setTimeout(() => {
      if (!finalized) {
        finalize({ isError: false, exitCode: 2 });
      }
    }, END_TURN_GRACE_MS);
  };
  const processEntry = (entry) => {
    if (finalized || !entry || typeof entry !== "object") return;
    const e = entry;
    const message = e.message;
    if (isRateLimitErrorRow(e)) {
      markLimitHit();
      return;
    }
    const apiErrorTag = terminalApiErrorTag(e);
    if (apiErrorTag !== null) {
      const errorText = collectAssistantText(message).trim() || apiErrorTag;
      process.stderr.write(
        `maestro-p: claude reported a terminal API error (${apiErrorTag}): ${errorText}
`
      );
      finalize({ isError: true, error: errorText, exitCode: 8 });
      return;
    }
    if (slashCommandPrompt) {
      const unknownCommand = unknownSlashCommandError(e);
      if (unknownCommand !== null) {
        process.stderr.write(`maestro-p: claude refused the slash command: ${unknownCommand}
`);
        finalize({ isError: true, error: unknownCommand, exitCode: 8 });
        return;
      }
      const commandOutput = localCommandOutput(e);
      if (commandOutput !== null) {
        if (graceTimer) clearTimeout(graceTimer);
        reply.setIfEmpty(commandOutput);
        if (typeof e.sessionId === "string" && e.sessionId) resolvedSessionId = e.sessionId;
        graceTimer = setTimeout(() => {
          if (!finalized) {
            finalize({ isError: false, exitCode: 0 });
          }
        }, END_TURN_GRACE_MS);
        return;
      }
    }
    if (message && message.model === "<synthetic>") return;
    if (e.type === "assistant" && message) {
      if (graceTimer) {
        clearTimeout(graceTimer);
        graceTimer = null;
      }
      reply.addAssistant(message);
      turnUsage.note(message);
      emitter.emitAssistantMessage(message);
      openToolCalls.noteAssistant(message);
      const planText = extractExitPlanText(message);
      if (planText !== null) {
        reply.appendIfMissing(planText);
        finalize({ isError: false, exitCode: 0 });
        return;
      }
      const questionText = extractAskUserQuestionText(message);
      if (questionText !== null) {
        reply.appendIfMissing(questionText);
        finalize({ isError: false, exitCode: 0 });
        return;
      }
      if (message.stop_reason === "end_turn") {
        graceTimer = setTimeout(() => {
          if (!finalized) {
            finalize({ isError: false, exitCode: 0 });
          }
        }, END_TURN_GRACE_MS);
      }
      return;
    }
    if (e.type === "user" && message) {
      if (graceTimer) {
        clearTimeout(graceTimer);
        graceTimer = null;
      }
      if (hasToolResultBlock(message)) {
        openToolCalls.noteToolResult(message);
        reply.addToolResult();
        emitter.emitUserMessage(message);
        return;
      }
      checkPromptEchoRow(e);
      return;
    }
  };
  const checkPromptEchoRow = (e) => {
    if (promptEchoChecked || finalized || e.type !== "user") return;
    const echo = promptEchoText(e);
    if (echo === null) return;
    promptEchoChecked = true;
    const mismatch = isPromptEchoVerifiable(prompt) ? checkPromptEcho(prompt, echo) : null;
    if (mismatch) {
      process.stderr.write(
        `maestro-p: claude received a damaged prompt (${mismatch.receivedBytes} of ${mismatch.sentBytes} bytes; first missing text: "${mismatch.missingFrom}"). The terminal dropped part of the input. Stopping the turn and failing with prompt_truncated.
`
      );
      driver.kill("SIGTERM");
      finalize({ isError: true, error: "prompt_truncated", exitCode: 6 });
    }
  };
  const subagentStream = new SubagentStream();
  const processSubagentEntry = (entry, parentToolUseId) => {
    if (finalized || !initEmitted) return;
    const forwarded = subagentStream.forward(entry, parentToolUseId);
    if (forwarded?.type === "assistant") {
      emitter.emitAssistantMessage(forwarded.message, parentToolUseId);
    } else if (forwarded?.type === "user") {
      emitter.emitUserMessage(forwarded.message, parentToolUseId);
    }
  };
  const flushPending = () => {
    for (const entry of pendingEntries) {
      processEntry(entry);
    }
    pendingEntries.length = 0;
  };
  const emitInitNow = (model = null) => {
    if (initEmitted) return;
    emitter.emitInit({
      sessionId: initSessionId ?? resolvedSessionId,
      model: resolveInitModel(model, resumedModel),
      cwd
    });
    initEmitted = true;
    flushPending();
  };
  const armInit = (sessionId) => {
    initSessionId = sessionId;
    for (const pending of pendingEntries) {
      const trigger = initModelFromEntry(pending);
      if (trigger) {
        emitInitNow(trigger.model);
        return;
      }
    }
  };
  const watchSubagents = (jsonlPath) => {
    subagents = new SubagentWatcher({ sessionTranscriptPath: jsonlPath });
    subagents.on("entry", processSubagentEntry);
    subagents.on("parse-error", handleParseError);
    subagents.start();
  };
  const handleEntry = (entry) => {
    const cost = parseCostStateRow(entry);
    if (cost) {
      costState = cost;
      return;
    }
    if (!isPreTurnRow(entry)) markFirstEntrySeen();
    if (!initEmitted) {
      if (entry && typeof entry === "object") {
        checkPromptEchoRow(entry);
      }
      pendingEntries.push(entry);
      if (initSessionId !== null) {
        const trigger = initModelFromEntry(entry);
        if (trigger) emitInitNow(trigger.model);
      }
      return;
    }
    processEntry(entry);
  };
  const watchRotatedSession = (currentSessionId, sentAt) => {
    if (!slashCommandPrompt) return;
    discoverSessionId({
      configDir,
      cwd,
      spawnTimestamp: sentAt,
      excludeSessionIds: /* @__PURE__ */ new Set([currentSessionId]),
      timeoutMs: args.maxWaitSeconds * 1e3
    }).then(
      async (rotated) => {
        if (finalized) return;
        rotatedTailer = new JsonlTailer({ path: rotated.jsonlPath, skipExisting: false });
        rotatedTailer.on("entry", (entry) => {
          markFirstEntrySeen();
          if (!initEmitted) {
            initSessionId = rotated.sessionId;
            emitInitNow();
          }
          if (localCommandOutput(entry) !== null) processEntry(entry);
        });
        rotatedTailer.on("parse-error", handleParseError);
        await rotatedTailer.start();
      },
      () => {
      }
    );
  };
  const handleParseError = (payload) => {
    const snippet = payload.line.length > 200 ? `${payload.line.slice(0, 200)}\u2026` : payload.line;
    process.stderr.write(
      `maestro-p: JSONL parse error: ${payload.error.message} - line: ${snippet}
`
    );
  };
  driver.on("limit-hit", markLimitHit);
  driver.on("exit", () => {
    if (finalized) return;
    process.stderr.write(
      formatScreenTailReport(
        "claude exited before the turn finished. Failing with tui_exited.",
        driver.getScreenTail()
      )
    );
    finalize({
      isError: true,
      error: "tui_exited",
      exitCode: 1,
      screen: driver.getFailureScreen()
    });
  });
  driver.on("workspace-untrusted", () => {
    if (finalized) return;
    process.stderr.write(workspaceUntrustedHint(cwd));
    finalize({ isError: true, error: "workspace_untrusted", exitCode: 7 });
  });
  driver.on("add-dir-untrusted", (dir) => {
    if (finalized) return;
    process.stderr.write(addDirUntrustedHint(dir));
    finalize({ isError: true, error: "add_dir_untrusted", exitCode: 10 });
  });
  driver.on("startup-dialog-blocked", (option) => {
    if (finalized) return;
    const screen = driver.getFailureScreen();
    process.stderr.write(formatScreenTailReport(startupDialogBlockedMessage(option), screen));
    finalize({ isError: true, error: "startup_dialog_blocked", exitCode: 11, screen });
  });
  driver.on("ready-timeout", () => {
    if (finalized) return;
    process.stderr.write(
      formatScreenTailReport(readyTimeoutMessage(args.readyTimeoutSeconds), driver.getScreenTail())
    );
    finalize({
      isError: true,
      error: "ready_timeout",
      exitCode: 4,
      screen: driver.getFailureScreen()
    });
  });
  installStopSignalHandlers({
    onStop: (signal) => {
      if (finalized) return;
      finalize({
        isError: true,
        error: "interrupted",
        exitCode: STOP_EXIT_CODES[signal],
        stopped: true
      });
    },
    onForce: (signal) => {
      driver.kill("SIGKILL");
      cleanupStreamJsonImages(tempImagePaths);
      process.exit(STOP_EXIT_CODES[signal]);
    }
  });
  const settled = () => new Promise(() => void 0);
  await driver.start();
  if (finalized) return settled();
  const firstByteTimeoutMs = args.firstByteTimeoutSeconds * 1e3;
  firstByteTimer = setTimeout(() => {
    if (finalized || firstEntrySeen) return;
    process.stderr.write(
      formatScreenTailReport(
        `no transcript output within ${args.firstByteTimeoutSeconds}s of sending the prompt - claude never started the turn (prompt may have been swallowed by a startup modal). Failing with first_byte_timeout.`,
        driver.getScreenTail()
      )
    );
    finalize({
      isError: true,
      error: "first_byte_timeout",
      exitCode: 5,
      screen: driver.getFailureScreen()
    });
  }, firstByteTimeoutMs);
  if (resumeSessionId) {
    const jsonlPath = sessionTranscriptPath(configDir, cwd, resumeSessionId);
    tailer = new JsonlTailer({ path: jsonlPath, skipExisting: true });
    tailer.on("entry", handleEntry);
    tailer.on("parse-error", handleParseError);
    await tailer.start();
    await waitForEvent(driver, "ready");
    if (finalized) return settled();
    resumedModel = lastModelAttachment(jsonlPath);
    costBaseline = readLastClaudeCostState(jsonlPath) ?? null;
    watchSubagents(jsonlPath);
    armInit(resumeSessionId);
    watchRotatedSession(resumeSessionId, Date.now());
    await driver.send(prompt);
    if (finalized) return settled();
    startResubmitLoop();
  } else {
    await waitForEvent(driver, "ready");
    if (finalized) return settled();
    const discoveryPromise = discoverSessionId({
      configDir,
      cwd,
      spawnTimestamp: startMs,
      expectSessionId: freshSessionId ?? void 0,
      // Bound discovery by the first-byte budget, not the (much larger)
      // idle budget. The session file only appears once claude actually
      // starts the turn, so "file never showed up" is the same failure as
      // "no first byte" - both should fail fast rather than ride the full
      // --max-wait window. The FLOOR still covers a slow cold start.
      timeoutMs: Math.max(DISCOVERY_TIMEOUT_FLOOR_MS, firstByteTimeoutMs)
    });
    if (freshSessionId) watchRotatedSession(freshSessionId, Date.now());
    await driver.send(prompt);
    if (finalized) return settled();
    startResubmitLoop();
    let discovered;
    try {
      discovered = await discoveryPromise;
    } catch (err) {
      if (!finalized) {
        process.stderr.write(
          formatScreenTailReport(
            `session discovery failed: ${err instanceof Error ? err.message : String(err)}`,
            driver.getScreenTail()
          )
        );
        finalize({
          isError: true,
          error: "first_byte_timeout",
          exitCode: 5,
          screen: driver.getFailureScreen()
        });
      }
      return new Promise(() => void 0);
    }
    if (finalized) return settled();
    resolvedSessionId = discovered.sessionId;
    tailer = new JsonlTailer({ path: discovered.jsonlPath, skipExisting: false });
    tailer.on("entry", handleEntry);
    tailer.on("parse-error", handleParseError);
    await tailer.start();
    watchSubagents(discovered.jsonlPath);
    armInit(discovered.sessionId);
  }
  if (finalized) return settled();
  watchdogTimer = setInterval(() => {
    if (finalized || !tailer) return;
    const lastByteAt = Math.max(tailer.getLastByteAt(), subagents?.getLastByteAt() ?? 0);
    const idleMs = Date.now() - lastByteAt;
    if (idleMs > args.maxWaitSeconds * 1e3) {
      if (idleMs < OPEN_TOOL_SILENCE_CEILING_MS && openToolCalls.runningUnattended(permissionsBypassed)) {
        return;
      }
      process.stderr.write(
        formatScreenTailReport(
          idleTimeoutMessage(idleMs, args.maxWaitSeconds),
          driver.getScreenTail()
        )
      );
      finalize({
        isError: true,
        error: "timeout",
        exitCode: 3,
        screen: driver.getFailureScreen()
      });
    }
  }, WATCHDOG_INTERVAL_MS);
  return new Promise(() => void 0);
}
async function statusMode(args) {
  const cwd = process.cwd();
  const configDir = resolveConfigDir();
  const binPath = resolveBinPath();
  const childEnv = buildChildEnv();
  const driver = new TuiDriver({
    binPath,
    args: args.passThroughArgs,
    cwd,
    env: childEnv,
    // Parse the /usage panel from the full raw screen, not the `\n`-delimited
    // 'line' events: heavier panels paint via cursor-addressing with no line
    // feeds, so the 'line' stream is empty and the content would be lost.
    captureScreen: true,
    // Set by Maestro's usage sampler, which runs this from a dedicated folder
    // it owns and keeps empty. In the home or temp dir claude's trust prompt
    // defaults to "No, exit", so without this the probe cannot reach /usage.
    // Never honored implicitly: trust persists for that folder.
    acceptWorkspaceTrust: acceptsWorkspaceTrust()
  });
  const lines = [];
  let lastLineAt = 0;
  driver.on("line", (line) => {
    lines.push(line);
    lastLineAt = Date.now();
    if (args.streamThinking) {
      process.stderr.write(`${line}
`);
    }
  });
  let apiBilling = false;
  driver.on("api-billing", () => {
    apiBilling = true;
  });
  let statusFinalized = false;
  driver.on("workspace-untrusted", () => {
    if (statusFinalized) return;
    statusFinalized = true;
    process.stderr.write(workspaceUntrustedHint(cwd));
    driver.kill("SIGTERM");
    process.exit(1);
  });
  driver.on("add-dir-untrusted", (dir) => {
    if (statusFinalized) return;
    statusFinalized = true;
    process.stderr.write(addDirUntrustedHint(dir));
    driver.kill("SIGTERM");
    process.exit(1);
  });
  driver.on("startup-dialog-blocked", (option) => {
    if (statusFinalized) return;
    statusFinalized = true;
    process.stderr.write(
      formatScreenTailReport(startupDialogBlockedMessage(option), driver.getFailureScreen())
    );
    driver.kill("SIGTERM");
    process.exit(1);
  });
  driver.on("exit", () => {
    if (statusFinalized) return;
    statusFinalized = true;
    process.stderr.write("maestro-p: claude TUI exited before /usage panel could render\n");
    process.exit(1);
  });
  installStopSignalHandlers({
    onStop: (signal) => {
      if (statusFinalized) return;
      statusFinalized = true;
      void driver.quit().catch(() => {
      }).finally(() => {
        process.exit(STOP_EXIT_CODES[signal]);
      });
    },
    onForce: (signal) => {
      driver.kill("SIGKILL");
      process.exit(STOP_EXIT_CODES[signal]);
    }
  });
  const stopped = () => new Promise(() => void 0);
  const startedAt = Date.now();
  const deadline = startedAt + STATUS_RETRY_DEADLINE_MS;
  await driver.start();
  await waitForEvent(driver, "ready");
  if (statusFinalized) return stopped();
  const settleUsagePanel = async () => {
    await new Promise((resolve2) => setTimeout(resolve2, STATUS_INITIAL_WAIT_MS));
    let quietSince = Date.now();
    let lastSeenAt = lastLineAt;
    while (Date.now() - quietSince < STATUS_QUIET_DEBOUNCE_MS && Date.now() < deadline) {
      await new Promise((resolve2) => setTimeout(resolve2, STATUS_DEBOUNCE_POLL_MS));
      if (lastLineAt !== lastSeenAt) {
        lastSeenAt = lastLineAt;
        quietSince = Date.now();
      }
    }
  };
  const dumpRaw = (raw, attempt) => {
    const dumpPath = process.env.MAESTRO_P_DUMP_RAW;
    if (!dumpPath) return;
    try {
      fs8.writeFileSync(attempt === 1 ? dumpPath : `${dumpPath}.attempt${attempt}`, raw, "utf8");
    } catch {
    }
  };
  let attempts = 0;
  let retryDelay = STATUS_RETRY_INITIAL_DELAY_MS;
  let parsed = null;
  for (; ; ) {
    attempts += 1;
    driver.send("/usage");
    await settleUsagePanel();
    if (statusFinalized) return stopped();
    const raw = driver.getScreenCapture() || lines.join("\n");
    dumpRaw(raw, attempts);
    parsed = parseUsage(raw, (/* @__PURE__ */ new Date()).toISOString(), configDir);
    if (parsed) break;
    if (apiBilling) break;
    if (Date.now() + retryDelay + STATUS_ATTEMPT_COST_MS > deadline) break;
    await new Promise((resolve2) => setTimeout(resolve2, retryDelay));
    if (statusFinalized) return stopped();
    retryDelay = Math.min(retryDelay * 2, STATUS_RETRY_MAX_DELAY_MS);
  }
  statusFinalized = true;
  if (parsed) {
    const emitter = new JsonEmitter();
    emitter.emitStatus(parsed);
    await driver.quit();
    process.exit(0);
  }
  if (apiBilling) {
    const { reason } = diagnoseApiUsageBilling(childEnv, configDir);
    process.stderr.write(`maestro-p: ${reason} There is no plan usage to report.
`);
  } else {
    const elapsedMs = Date.now() - startedAt;
    process.stderr.write(
      `maestro-p: failed to parse /usage output after ${attempts} attempt${attempts === 1 ? "" : "s"} over ${Math.round(elapsedMs / 100) / 10}s
`
    );
  }
  await driver.quit();
  process.exit(1);
}
async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.mode === "status") {
    await statusMode(args);
    return;
  }
  await runMode(args);
}
for (const stream of [process.stdout, process.stderr]) {
  stream.on("error", (err) => {
    if (err?.code === "EPIPE" || err?.code === "ERR_STREAM_DESTROYED") {
      process.exit(0);
    }
    throw err;
  });
}
main().catch((err) => {
  const message = err instanceof Error ? err.message : String(err);
  process.stderr.write(`maestro-p: ${message}
`);
  process.exit(1);
});
//# sourceMappingURL=maestro-p.js.map
