// /privacy 패널의 버튼. 누구나 누를 수 있고 DM에서도 받는다. 켜기와 사용 중지는 바로 저장하고, 삭제는 확인 화면을 거친다.
// 열린 재생의 누적 정리는 사용자 설정이 바뀌었다는 알림에 맡긴다

import type { ButtonInteraction } from "discord.js";
import { PRIVACY, customId, partsOf } from "../../ui/custom-ids.ts";
import { LIFETIME, noticeSelf, updateSelf } from "../../ui/delivery.ts";
import { post } from "../../ui/frame.ts";
import { privateText } from "../../ui/language.ts";
import { setPersonalListening, type PersonalAction } from "../../usecases/listening-settings.ts";
import { panelView } from "../commands/privacy.ts";
import { route, type Route } from "./route.ts";

// 버튼의 동작과 저장할 일. delete는 확인 화면만 그린다(저장하지 않는다)
const SAVES: Record<string, PersonalAction> = { on: "on", pause: "pause", "delete-ok": "delete" };

async function press(interaction: ButtonInteraction) {
  const { action } = partsOf(interaction.customId);
  const save = SAVES[action];
  if (save) {
    const result = setPersonalListening(interaction.user.id, save);
    if (!result.ok) return noticeSelf(interaction, privateText(interaction).errors.notice(result.code));
  }
  await updateSelf(interaction, post(panelView(interaction, action === "delete")), LIFETIME.screen);
}

const routes: Route[] = [route("button", customId(PRIVACY), press), route("dmButton", customId(PRIVACY), press)];

export { routes };
