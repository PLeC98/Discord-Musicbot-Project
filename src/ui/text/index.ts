// SPDX-FileCopyrightText: 2026 PLeC
// SPDX-License-Identifier: AGPL-3.0-or-later

// 봇 문구의 진입점. 언어를 받아 그 언어의 번들을 준다. 언어 폴더(locales/<언어>/bot/)를 밖에서 직접 import하지 않는다

import * as ko from "../../../locales/ko/bot/index.ts";
import type { TextShape } from "./contract.ts";
import { bundles, withErrors } from "./bundle.ts";
import type { TextLanguage } from "../../rules/languages.ts";

type BotSource = TextShape<typeof ko>;

const SOURCES: Readonly<Record<TextLanguage, BotSource>> = { ko };

const { textFor, missingText } = bundles(SOURCES, withErrors<BotSource>);

type BotText = ReturnType<typeof textFor>;

export { textFor, missingText };
export type { BotText, BotSource };
