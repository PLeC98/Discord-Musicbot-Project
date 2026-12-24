<!-- SPDX-FileCopyrightText: 2026 PLeC -->
<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->

<template>
  <!-- 서버 화면. 위에 "지금 재생" 띠를 두고, 아래에서 대기열이 남는 높이를 다 쓴다(태블릿, PC는 대기열만 스크롤된다).
       대기열이 1열 목록이라 넓어도 행만 길어지므로 폭을 제한해 가운데에 둔다 -->
  <!-- 휴대폰(sheetMode): 플레이어가 화면 높이를 채우고 대기열은 바텀 시트(스포티파이식). 시트 헤더(76px)만큼 아래를 비운다.
       가로는 자른다(clip): 앨범 아트를 밀어 넘길 때 화면 밖에 놓인 앨범 아트가 바탕화면에 가로 스크롤바를 잠깐 만들어 그만큼 높이가 줄며 아래가 움찔한다 -->
  <div class="w-full max-w-7xl mx-auto flex flex-col" :class="sheetMode ? (short ? 'relative h-full overflow-x-clip px-6 pt-4 pb-18' : 'relative h-full overflow-x-clip px-6 pt-6 pb-22') : 'px-(--gap-out) pt-(--gap-out) min-h-full md:h-full pb-[calc(var(--gap-out)+var(--player))] md:pb-(--gap-out)'">
    <!-- 음성 상태는 넓은 화면에서만 위 막대에 둔다. 휴대폰은 아래 줄에 있다 -->
    <!-- 돌아가기는 이전 화면이 아니라 늘 서버 목록으로 간다(다른 서버에서 건너왔어도 나가는 길은 하나) -->
    <Teleport to="#topbar-start" defer>
      <router-link to="/servers" :class="TOPBAR_TEXT_BTN" :aria-label="text.shell.serverList" v-tooltip="isPhone ? text.shell.serverList : null"
        ><Icon name="arrow_back" /><span class="hidden md:inline text-sm font-semibold truncate">{{ text.shell.serverList }}</span></router-link
      >
    </Teleport>
    <Teleport to="#topbar-end" defer>
      <span class="hidden lg:flex items-center gap-1 text-xs text-on-surface-variant truncate"
        ><Icon :name="voiceLine.icon" :size="16" :fill="player.sameVoice" :class="player.sameVoice ? 'text-primary' : ''" /><span class="truncate">{{ voiceLine.text }}</span></span
      >
      <!-- 휴대폰은 위 막대가 메뉴, 돌아가기, 서버 이름, 알림으로 차 있어 서버 리캡과 설정을 ⋮ 메뉴 하나에 담는다 -->
      <span v-if="isPhone" class="relative flex">
        <MoreMenu :items="serverMenu" :label="recapDot ? `${text.editor.more}, ${text.listeningRecap.announce.dot}` : text.editor.more" :button-class="TOPBAR_BTN" :icon-size="24" />
        <span v-if="recapDot" class="pointer-events-none absolute top-1.5 right-1.5 size-1.5 rounded-full bg-error" aria-hidden="true"></span>
      </span>
      <template v-else>
        <router-link :to="`/servers/${guildId}/recap`" v-tooltip="T.serverRecap" :class="[TOPBAR_BTN, 'relative']" :aria-label="recapDot ? `${T.serverRecap}, ${text.listeningRecap.announce.dot}` : T.serverRecap"><Icon name="music_history" /><span v-if="recapDot" class="pointer-events-none absolute top-1.5 right-1.5 md:top-0.5 md:right-0.5 size-1.5 rounded-full bg-error" aria-hidden="true"></span></router-link>
        <router-link v-if="player.hasSettings" :to="`/servers/${guildId}/settings`" v-tooltip="T.serverSettings" :class="TOPBAR_BTN" :aria-label="T.serverSettings"><Icon name="tune" /></router-link>
      </template>
    </Teleport>

    <!-- 휴대폰: 글, 버튼 뒤의 받침. 곡마다 배경화면 색이 달라 앨범 아트 아래 글이 묻히지 않게 깐다.
         이 화면 안에 두면 스크롤바 자리만 받침 없이 남아 바탕화면 전체(desk-back)에 깐다 -->
    <Teleport to="#desk-back" defer>
      <div
        v-if="sheetMode && !loading && pageDone && !loadError"
        class="absolute inset-0"
        :class="
          short
            ? 'bg-[linear-gradient(to_right,transparent_0%,color-mix(in_oklab,var(--md-surface)_13%,transparent)_20%,color-mix(in_oklab,var(--md-surface)_33%,transparent)_35%,color-mix(in_oklab,var(--md-surface)_50%,transparent)_50%,color-mix(in_oklab,var(--md-surface)_60%,transparent)_62%)]'
            : 'bg-[linear-gradient(to_bottom,transparent_35%,color-mix(in_oklab,var(--md-surface)_13%,transparent)_46%,color-mix(in_oklab,var(--md-surface)_33%,transparent)_55%,color-mix(in_oklab,var(--md-surface)_50%,transparent)_64%,color-mix(in_oklab,var(--md-surface)_60%,transparent)_72%)]'
        "
        aria-hidden="true"
      ></div>
    </Teleport>

    <!-- 처음 읽는 동안: 다 읽은 배치(넓으면 지금 재생 창과 대기열 창, 휴대폰은 큰 앨범 아트와 조작)의 뼈대 -->
    <div v-if="loading || !pageDone" class="flex-1 min-h-0" :class="sheetMode ? 'flex flex-col' : 'grid content-start md:content-stretch gap-(--gap-in) grid-cols-1 md:grid-rows-[auto_minmax(0,1fr)]'" role="progressbar" :aria-label="text.common.loading">
      <template v-if="pageShown && !sheetMode">
        <AppWindow>
          <div class="flex items-center gap-4">
            <span class="bone shrink-0 size-22 @xl/win:size-28 @4xl/win:size-32 rounded-sm @xl/win:rounded-md"></span>
            <span class="min-w-0 flex-1 flex flex-col gap-2.5">
              <span class="bone h-6 w-1/3 rounded-full" style="--i: 1"></span>
              <span class="bone h-4 w-1/4 rounded-full" style="--i: 1.5"></span>
            </span>
            <span class="hidden @xl/win:flex items-center gap-3 shrink-0">
              <span v-for="i in 5" :key="i" class="bone rounded-full" :class="i === 3 ? 'size-16' : 'size-10'" :style="{ '--i': 2 + i * 0.5 }"></span>
            </span>
          </div>
          <div class="mt-3 h-10 flex items-center"><span class="bone h-1 w-full rounded-full" style="--i: 3"></span></div>
        </AppWindow>
        <AppWindow :title="P.queue" icon="queue_music" class="max-h-[80dvh] md:max-h-none">
          <span class="bone h-12 rounded-full" style="--i: 1"></span>
          <div class="mt-3 flex flex-col">
            <div v-for="i in 6" :key="i" class="flex items-center gap-3 h-16 px-2">
              <span class="bone size-12 shrink-0 rounded-sm ml-10" :style="{ '--i': 1 + i }"></span>
              <span class="flex-1 flex flex-col gap-1.5">
                <span class="bone h-3.5 w-1/3 rounded-full" :style="{ '--i': 1.5 + i }"></span>
                <span class="bone h-3 w-1/5 rounded-full" :style="{ '--i': 2 + i }"></span>
              </span>
            </div>
          </div>
        </AppWindow>
      </template>
      <template v-else-if="pageShown">
        <div class="flex-1 min-h-0 flex items-center justify-center @container-size"><span class="bone size-[min(100cqw,100cqh)] rounded-md"></span></div>
        <span class="bone mt-6 h-7 w-2/3 rounded-full" style="--i: 2"></span>
        <span class="bone mt-2 h-4 w-1/3 rounded-full" style="--i: 2.5"></span>
        <span class="bone mt-5 h-1 rounded-full" style="--i: 3"></span>
        <div class="mt-11 mb-20 flex items-center justify-between">
          <span v-for="i in 5" :key="i" class="bone rounded-full" :class="i === 3 ? 'size-16' : 'size-10'" :style="{ '--i': 3 + i * 0.5 }"></span>
        </div>
      </template>
    </div>

    <!-- 서버가 없거나 멤버가 아니면 재시도해도 같아 서버 목록으로 보낸다. 그 밖은 다시 시도한다 -->
    <PageError v-else-if="loadError" :icon="loadGone ? 'block' : 'cloud_off'" :text="loadError">
      <BaseButton v-if="loadGone" variant="secondary" @click="router.push('/servers')"><Icon name="dns" :size="20" />{{ text.common.toServerList }}</BaseButton>
      <BaseButton v-else variant="secondary" @click="retryLoad"><Icon name="refresh" :size="20" />{{ text.shell.retry }}</BaseButton>
    </PageError>

    <div v-else class="flex-1 min-h-0" :class="sheetMode ? 'relative flex flex-col' : 'grid content-start md:content-stretch gap-(--gap-in) grid-cols-1 md:grid-rows-[auto_minmax(0,1fr)]'">
      <!-- 지금 재생 띠. 곡이 없어도 같은 줄들을 두어 높이가 같다 -->
      <AppWindow v-if="!sheetMode">
        <div class="relative transition-[filter] effects" :class="locked && 'blur-sm saturate-50 pointer-events-none select-none'">
          <div class="flex items-center gap-4">
            <!-- 아트. 누르면 크게 본다 -->
            <button v-if="deskArt" type="button" class="group/art relative shrink-0 size-22 @xl/win:size-28 @4xl/win:size-32 rounded-sm @xl/win:rounded-md overflow-hidden bg-surface-container-high cursor-zoom-in transition-[border-radius] effects hover:rounded-xl" v-tooltip="T.enlarge" :aria-label="T.enlargeArt" @click="openArt(null)">
              <img :src="deskArt" alt="" class="size-full object-cover transition-[filter] effects group-hover/art:brightness-90" :style="deskZoom > 1 ? { scale: deskZoom } : undefined" @load="noteArt($event, artShown)" @error="noteArt($event, artShown) === 'broken' && (brokenArt = artShown)" />
              <span class="absolute right-1 bottom-1 @xl/win:right-2 @xl/win:bottom-2 size-7 rounded-full bg-black/45 text-white flex items-center justify-center opacity-0 transition-opacity effects group-hover/art:opacity-100"><Icon name="open_in_full" :size="16" /></span>
            </button>
            <span v-else class="shrink-0 size-22 @xl/win:size-28 @4xl/win:size-32 rounded-sm @xl/win:rounded-md bg-surface-container-high text-on-surface-variant flex items-center justify-center"><Icon :name="track ? 'audio_file' : 'music_off'" :size="36" /></span>

            <div class="min-w-0 flex-1">
              <!-- 출처 줄 아래와 아티스트 위 간격을 같게(제목이 가운데). 좁은 창의 아트(88px)는 이 그룹 높이(출처 32px + 6px + 제목 + 6px + 아티스트)에 맞춘다.
                   곡이 없으면 이 줄을 숨겨 "재생 중인 곡이 없어요" 두 줄이 아트 높이의 가운데에 온다 -->
              <div v-if="track" class="flex items-center gap-2 mb-1.5 min-w-0 h-8">
                <!-- 좁은 창은 하이라이트, 정지 공간을 지키려고 "내가 넣은 곡"을 뺀다 -->
                <Transition name="fade" mode="out-in">
                  <span :key="track.url" class="min-w-0 flex items-center gap-2"><TrackChips :track="track" :mine="mine" :held="player.heldBy" mine-class="hidden! @xl/win:inline-flex!" /></span>
                </Transition>
                <!-- 좁은 창: 하이라이트, 정지는 이 줄 오른쪽 끝 -->
                <div class="@xl/win:hidden ml-auto flex items-center gap-2 shrink-0">
                  <PlayerActions small :player="player" :highlight="highlightMarker !== null" :busy="isBusy" @highlight="jumpToHighlight" @stop="showStopConfirm = true" />
                </div>
              </div>
              <!-- 링크는 글자에만 건다(줄 전체가 눌리지 않게) -->
              <Transition name="fade" mode="out-in">
                <div v-if="track" :key="track.url" class="font-round font-semibold leading-tight text-on-surface line-clamp-1 @xl/win:line-clamp-2 text-lg @xl/win:text-xl @4xl/win:text-2xl">
                  <a :href="track.url" target="_blank" rel="noopener" class="no-underline hover:underline decoration-2 underline-offset-4">{{ songTitle(track.title) }}</a>
                </div>
                <div v-else key="none" class="font-round font-semibold leading-tight text-on-surface-variant line-clamp-1 text-lg @xl/win:text-xl @4xl/win:text-2xl">{{ P.nothingPlaying }}</div>
              </Transition>
              <Transition name="fade" mode="out-in">
                <div :key="track?.url ?? 'none'" class="mt-1.5 text-sm @xl/win:text-base text-on-surface-variant truncate">{{ track ? track.artist || " " : T.addToPlay }}</div>
              </Transition>
            </div>

            <!-- 넓은 창: 조작은 아트, 제목 오른쪽 -->
            <div class="hidden @xl/win:block shrink-0">
              <PlayerControls :player="player" :busy="isBusy" @shuffle="shuffle" @previous="previous" @pause="togglePause" @skip="skip" @loop="cycleLoop" />
            </div>
          </div>

          <!-- 진행 줄. 넓은 창은 끝에 [볼륨 | 하이라이트, 정지], 좁은 창은 [볼륨 버튼] -->
          <SeekRow class="mt-3" :time="timeText" :length="lengthText" :bar="seekView" :grabbable="seekable && Boolean(player.canControl)" @grab="grabSeek">
            <div class="hidden @xl/win:flex items-center gap-2 shrink-0 pl-2">
              <div class="flex items-center gap-2 h-10 pl-2 pr-3 rounded-full bg-surface-container-high/60">
                <span class="flex text-on-surface-variant"><VolumeIcon :level="volumeShown" :size="24" /></span>
                <VolumeSlider class="w-24 @4xl/win:w-30" :level="volumeShown" :disabled="!player.canControl || !player.hasPlayer" @input="volumeInput" @change="volumeChange" />
              </div>
              <span class="w-px h-6 bg-outline-variant/60"></span>
              <PlayerActions :player="player" :highlight="highlightMarker !== null" :busy="isBusy" @highlight="jumpToHighlight" @stop="showStopConfirm = true" />
            </div>
            <!-- 좁은 창: 볼륨은 버튼 하나. 누르면 슬라이더 말풍선 -->
            <div class="@xl/win:hidden relative shrink-0">
              <button type="button" :class="[ROUND_BTN, 'text-on-surface-variant', volumeOpen ? 'bg-secondary-container text-on-secondary-container' : '']" :aria-label="T.volumeLabel(volumeShown)" :aria-expanded="volumeOpen" :disabled="!player.canControl || !player.hasPlayer" @click="volumeOpen = !volumeOpen"><VolumeIcon :level="volumeShown" :size="24" /></button>
              <div v-if="volumeOpen" class="fixed inset-0 z-40" @click="volumeOpen = false"></div>
              <Transition name="menu">
                <div v-if="volumeOpen" class="absolute right-0 bottom-full mb-2 z-50 pane-menu rounded-full h-12 pl-4 pr-3 flex items-center gap-2 origin-bottom-right">
                  <VolumeSlider class="w-40" :level="volumeShown" :bubble="false" @input="volumeInput" @change="volumeChange" />
                  <span class="w-7 text-right text-xs font-semibold nums">{{ volumeShown }}</span>
                </div>
              </Transition>
            </div>
          </SeekRow>

          <!-- 좁은 창: 조작 한 줄, 양끝까지 펼친다 -->
          <PlayerControls class="@xl/win:hidden mt-3" spread :player="player" :busy="isBusy" @shuffle="shuffle" @previous="previous" @pause="togglePause" @skip="skip" @loop="cycleLoop" />
          <div v-if="track && !player.canControl && player.sameVoice" class="mt-3 text-sm text-on-surface-variant flex items-center gap-2"><Icon name="lock" :size="16" />{{ noticeText("must-dj").body }}</div>
        </div>
        <Transition name="fade"><VoiceLockOverlay v-if="locked" /></Transition>
      </AppWindow>

      <!-- 휴대폰: 창 없이 바탕화면 위에 앨범 아트, 배지, 제목, 진행, 조작, 아래 줄을 쌓는다 -->
      <div v-else class="relative flex-1 min-h-0 flex flex-col">
        <!-- 낮은 화면(휴대폰 가로): 왼쪽에 높이에 맞춘 정사각형 앨범 아트, 오른쪽에 나머지(배지는 빼고 간격을 줄인다). 둘을 가운데로 모은다 -->
        <div class="flex-1 min-h-0 flex transition-[filter] effects" :class="[short ? 'flex-row items-center justify-center gap-6' : 'flex-col', locked && 'blur-sm saturate-50 pointer-events-none select-none']">
          <div class="min-h-0 flex items-center justify-center @container-size" :class="short ? 'h-full aspect-square shrink-0' : 'flex-1'">
            <!-- 좌우로 밀어 곡 넘기기: 왼쪽 = 다음 곡, 오른쪽 = 이전 곡(useArtSwipe). 앨범 아트는 [이전 | 지금 | 다음] 세 칸이 나란히 붙은 띠라 미는 동안 옆 곡 앨범 아트가 들어온다.
                 옆 칸은 칸 폭 + 2.5rem, 화면이 칸보다 넓으면 화면 밖에 둔다. 화면 끝까지 보이고 그 밖은 화면 맨 바깥 상자가 자른다.
                 옆 곡의 앨범 아트를 미리 불러 두어 넘어간 뒤 가운데에 바로 그려진다. 앨범 아트가 없으면 지금 칸과 같은 아이콘(넘어가며 아이콘이 바뀌지 않게)
                 사이드 드로어 쓸기는 여기서 받지 않는다(data-no-swipe). 밀었으면 크게 보기는 열지 않는다.
                 낮은 화면(가로)은 띠를 왼쪽으로만 움직인다(stack) -->
            <div class="relative size-[min(100cqw,100cqh)] shrink-0" :class="artSwipe.animating.value && !short && 'transition-[translate] duration-250 ease-smooth'" :style="short ? undefined : [ART_STEP, artSwipe.style.value]">
              <span v-if="art.hasPrevious" data-art-previous aria-hidden="true" :class="[ART_SIDE, short ? stackMotion : '-translate-x-(--art-step)']" :style="short ? stack.previous : undefined"><img v-if="phoneArt.previous" :src="phoneArt.previous" alt="" draggable="false" class="size-full object-cover" :style="previousZoom > 1 ? { scale: previousZoom } : undefined" @load="noteArt($event, art.previous)" @error="noteArt($event, art.previous)" /><Icon v-else name="audio_file" :size="64" /></span>
              <span v-if="art.hasNext" data-art-next aria-hidden="true" :class="[ART_SIDE, short ? stackMotion : 'translate-x-(--art-step)']" :style="short ? stack.next : undefined"><img v-if="phoneArt.next" :src="phoneArt.next" alt="" draggable="false" class="size-full object-cover" :style="nextZoom > 1 ? { scale: nextZoom } : undefined" @load="noteArt($event, art.next)" @error="noteArt($event, art.next)" /><Icon v-else name="audio_file" :size="64" /></span>
              <button
                v-if="phoneArt.now"
                ref="artSwipeEl"
                type="button"
                data-no-swipe
                class="relative size-full rounded-(--r-window) overflow-hidden bg-surface-container-high cursor-zoom-in shadow-[0_2px_6px_rgb(0_0_0/0.2),0_8px_24px_rgb(0_0_0/0.15)] select-none"
                :class="short && stackMotion"
                :style="short ? stack.now : undefined"
                :aria-label="T.enlargeArt"
                @pointerdown="artSwipe.down"
                @pointermove="artSwipe.move"
                @pointerup="artSwipe.up"
                @pointercancel="artSwipe.up"
                @click="artSwipe.swiped.value || openArt(null)"
              >
                <img :src="phoneArt.now" alt="" draggable="false" class="size-full object-cover" :style="nowZoom > 1 ? { scale: nowZoom } : undefined" @load="noteArt($event, art.now)" @error="noteArt($event, art.now) === 'broken' && (brokenArt = art.now)" />
              </button>
              <!-- 앨범 아트가 없는 곡도 같은 위치에서 밀어 넘긴다 -->
              <span v-else ref="artSwipeEl" data-no-swipe class="relative size-full rounded-(--r-window) bg-surface-container-high text-on-surface-variant flex items-center justify-center select-none" :class="short && stackMotion" :style="short ? stack.now : undefined" @pointerdown="artSwipe.down" @pointermove="artSwipe.move" @pointerup="artSwipe.up" @pointercancel="artSwipe.up"><Icon :name="track ? 'audio_file' : 'music_off'" :size="64" /></span>
            </div>
          </div>

          <div :class="short ? 'flex-1 min-w-0 max-w-md flex flex-col justify-center' : 'contents'">
            <div v-if="!short" class="shrink-0 mt-6 flex items-center gap-2 h-6">
              <Transition name="fade" mode="out-in">
                <span v-if="track" :key="track.url" class="flex items-center gap-2"><TrackChips :track="track" :mine="mine" :held="player.heldBy" /></span>
              </Transition>
            </div>
            <div class="shrink-0 flex items-center gap-3" :class="!short && 'mt-3'">
              <div class="min-w-0 flex-1">
                <!-- 길면 뉴스 티커처럼 옆으로 흐른다(마퀴) -->
                <Transition name="fade" mode="out-in">
                  <a v-if="track" :key="track.url" :href="track.url" target="_blank" rel="noopener" class="block no-underline font-round font-semibold leading-tight text-on-surface" :class="short ? 'text-xl' : 'text-2xl'"><MarqueeText :text="songTitle(track.title)" loop /></a>
                  <div v-else key="none" class="font-round font-semibold leading-tight text-on-surface-variant truncate" :class="short ? 'text-xl' : 'text-2xl'">{{ P.nothingPlaying }}</div>
                </Transition>
                <Transition name="fade" mode="out-in">
                  <!-- 컴포넌트를 Transition에 바로 두면 페이드 중에 곡이 또 바뀔 때(빠르게 두 번 넘김) 새 줄이 들어오지 않는다: 요소로 감싼다 -->
                  <div :key="track?.url ?? 'none'"><MarqueeText class="text-on-surface-variant" :class="short ? 'text-sm' : 'text-base'" :text="track ? track.artist || ' ' : T.addToPlay" loop /></div>
                </Transition>
              </div>
            </div>

            <!-- 진행: 막대 아래 양 끝에 시간 -->
            <SeekRow stacked class="shrink-0" :class="short ? 'mt-0.5' : 'mt-1'" :time="timeText" :length="lengthText" :bar="seekView" :grabbable="seekable && Boolean(player.canControl)" @grab="grabSeek" />

            <!-- 이전, 다음 버튼도 앨범 아트를 밀어 넘긴다(artSwipe.go) -->
            <PlayerControls spread class="shrink-0" :class="short ? 'mt-1' : 'mt-3'" :play-size="short ? 'size-14' : 'size-16'" :player="player" :busy="isBusy" @shuffle="shuffle" @previous="artSwipe.go(false)" @pause="togglePause" @skip="artSwipe.go(true)" @loop="cycleLoop" />

            <!-- 아래 줄: 볼륨 | 하이라이트, 정지. 음성 상태는 두지 않는다(같은 채널이 아니면 덮는 경고가, 봇이 없으면 곡 추가 칸이 말한다)
                 볼륨: 줄이 넓으면(400px 이상, 가로 화면) 막대를 늘 둔다. 좁으면 🔊 를 누를 때 왼쪽 빈 자리로 막대가 🔊 쪽에서 펼쳐진다
                 숫자는 핸들을 잡는 동안 말풍선으로 보인다 -->
            <div ref="volRowEl" class="shrink-0 flex items-center gap-2" :class="short ? 'mt-1' : 'mt-5'">
              <div class="relative flex-1 min-w-0 h-10 flex items-center gap-3">
                <div class="flex items-center [transition:clip-path_390ms_var(--ease-spring-fast),opacity_250ms_var(--ease-effects)]" :class="volumeInline ? 'ml-auto w-28 shrink-0' : ['absolute inset-y-0 left-1 right-0', volumeExpand ? '[clip-path:inset(-3rem_-1rem_-1rem_-1rem)]' : '[clip-path:inset(-3rem_-1rem_-1rem_100%)] opacity-0 pointer-events-none']">
                  <VolumeSlider
                    class="w-full"
                    :level="volumeShown"
                    :disabled="!player.canControl || !player.hasPlayer"
                    @input="
                      volumeTouched();
                      volumeInput($event);
                    "
                    @change="
                      volumeTouched();
                      volumeChange($event);
                    "
                  />
                </div>
              </div>
              <!-- 넓으면 아이콘만(막대가 늘 있다), 좁으면 펼치는 버튼 -->
              <span v-if="volumeInline" class="flex text-on-surface-variant"><VolumeIcon :level="volumeShown" :size="24" /></span>
              <button v-else type="button" :class="[ROUND_BTN, 'text-on-surface-variant', volumeExpand ? 'bg-secondary-container text-on-secondary-container' : '']" :aria-label="T.volumeLabel(volumeShown)" :aria-expanded="volumeExpand" :disabled="!player.canControl || !player.hasPlayer" @click="volumeExpand ? (volumeExpand = false) : volumeTouched()">
                <VolumeIcon :level="volumeShown" :size="24" />
              </button>
              <span class="w-px h-6 bg-outline-variant/60"></span>
              <PlayerActions :player="player" :highlight="highlightMarker !== null" :busy="isBusy" @highlight="jumpToHighlight" @stop="showStopConfirm = true" />
            </div>
            <div v-if="track && !player.canControl && player.sameVoice" class="shrink-0 mt-2 text-sm text-on-surface-variant flex items-center gap-2"><Icon name="lock" :size="16" />{{ noticeText("must-dj").body }}</div>
          </div>
        </div>
        <Transition name="fade"><VoiceLockOverlay v-if="locked" /></Transition>
      </div>

      <ArtLightbox v-model:open="artOpen" :track="artTrack ?? track" :content="artContent" />

      <!-- ── 대기열 ── -->
      <!-- 휴대폰은 같은 내용을 바텀 시트(QueueSheet)에 담는다 -->
      <component :is="sheetMode ? QueueSheet : AppWindow" :title="P.queue" icon="queue_music" v-bind="sheetMode ? { deskHeight: shell.deskHeight, next: nextTitle, compact: short } : { class: 'max-h-[80dvh] md:max-h-none' }">
        <template #badge>
          <span v-if="player.queue.length" class="h-6 px-2 rounded-full bg-secondary-container text-on-secondary-container text-xs font-semibold nums inline-flex items-center">{{ T.songs(player.queueTotal ?? player.queue.length) }}</span>
        </template>
        <template #actions>
          <span v-if="queueLength && player.queue.length" class="hidden @xl/win:inline text-xs text-on-surface-variant nums mr-1">{{ queueLength }}</span>
          <!-- 운영자가 자동재생을 껐거나 장르가 없으면 표시하지 않는다 -->
          <div v-if="player.autoplayReady" class="relative">
            <BaseButton type="button" size="sm" :variant="autoplayGenre ? 'warning' : 'ghost'" :disabled="!player.canControl || isBusy('autoplay')" v-tooltip="autoplayGenre ? T.autoplayOff : T.autoplayOn" @click="autoplayGenre ? setAutoplay(null) : toggleGenreMenu($event)">
              <Icon name="auto_awesome" :size="18" :fill="Boolean(autoplayGenre)" />
              <span>{{ T.autoplay }}</span>
              <span v-if="autoplayGenre" class="max-w-24 truncate opacity-80">· {{ autoplayGenreLabel ?? autoplayGenre }}</span>
            </BaseButton>
            <div v-if="genreMenu" class="fixed inset-0 z-40" @click="genreMenu = false"></div>
            <!-- 스크롤바 트랙은 둥근 모서리만큼 위아래를 비우고, 넘치면 오른쪽 여백을 줄인다 -->
            <!-- 아래에 공간이 없으면(휴대폰 대기열 시트가 접혀 화면 아래에 있을 때) 위로 연다 -->
            <Transition name="menu">
              <div v-if="genreMenu" ref="genreMenuEl" class="absolute right-0 z-50 w-70 max-h-80 overflow-y-auto rounded-3xl pane-menu [&::-webkit-scrollbar-track]:my-6.75" :class="[genreMenuUp ? 'bottom-full mb-2 origin-bottom-right' : 'top-full mt-2 origin-top-right', genreOverflowing ? 'py-2 pl-2 pr-1.25' : 'p-2']">
                <div class="px-3 pt-2 pb-2 text-xs font-semibold text-on-surface-variant">{{ T.whichGenre }}</div>
                <div class="grid grid-cols-2 gap-1">
                  <button v-for="g in genres" :key="g.id" type="button" class="tap state-layer h-10 px-3 rounded-2xl flex items-center gap-2 text-sm font-medium text-left cursor-pointer" @click="pickGenre(g.id)">
                    <EmojiGlyph v-if="g.emoji" :char="g.emoji" :size="20" class="shrink-0" />
                    <span class="truncate">{{ g.label }}</span>
                  </button>
                </div>
              </div>
            </Transition>
          </div>
        </template>

        <!-- 곡을 고르는 동안은 곡 추가 칸 위치에 고른 곡 막대를 둔다. 곡 추가 칸은 숨기기만 한다(입력하던 것, 열린 패널을 잃지 않게) -->
        <QueueAddBox v-show="!picking" :guild-id="guildId" :player="player" :queue-window="loadedCount" @state="applyState" />
        <div v-if="picking" class="shrink-0 h-12 flex items-center gap-1 pl-1 pr-1 rounded-[1.5rem] bg-secondary-container text-on-secondary-container">
          <button type="button" :class="iconButton(40, 'plain')" v-tooltip="T.clearPicks" :aria-label="T.clearPicks" @click="clearPicks"><Icon name="close" :size="24" /></button>
          <span class="flex-1 min-w-0 truncate text-sm font-medium nums">{{ T.picked(pickedCount) }}</span>
          <button type="button" :class="iconButton(40, 'plain')" v-tooltip="T.removePicked" :aria-label="T.removePicked" :disabled="isBusy('remove-picked')" @click="removePicked"><Icon name="delete" :size="24" /></button>
        </div>

        <!-- 떠 있는 재생 바 밑으로도 곡이 지나가고, 끝 곡은 바 위까지 올릴 수 있게 바 높이만큼 아래를 비운다.
             받은 곡 가운데 보이는 행 둘레만 그리고 위아래는 스페이서로 높이만(composables/row-window). 행 높이 64px 고정, 드래그도 그 높이로 순번을 계산한다 -->
        <Transition name="fade" mode="out-in">
          <div v-if="player.queue?.length > 0" ref="queueBoxRef" data-reorder-scroller class="mt-3 -mx-2 px-1 flex-1 min-h-0 overflow-y-auto flex flex-col md:pb-(--player)" :class="sheetMode && 'pb-[max(1rem,env(safe-area-inset-bottom))]'" :style="queueFade" @scroll.passive="onQueueScroll">
            <div class="shrink-0 flex flex-col" :style="{ paddingTop: `${queueTop}px`, paddingBottom: `${queueBottom}px` }">
              <div
                v-for="{ key, row: item, index: i } in queueSlots"
                :key="key"
                class="group/item relative shrink-0 flex items-center gap-3 h-16 pl-1 pr-1 rounded-lg select-none [-webkit-touch-callout:none]"
                :class="[isPicked(item) ? 'bg-secondary-container text-on-secondary-container' : 'hover:bg-on-surface/6', picking && removeAllowed(player, item) && 'cursor-pointer']"
                data-reorder
                :data-index="i"
                @click="pickClick($event, item) || queueArtClick($event, item)"
                @pointerdown="pressStart($event, item)"
                @pointermove="pressMove"
                @pointerup="cancelPress"
                @pointercancel="cancelPress"
                @contextmenu="pickContextMenu"
              >
                <span v-if="picking" class="shrink-0 flex" :class="isPicked(item) ? 'text-primary' : removeAllowed(player, item) ? 'text-outline' : 'text-outline opacity-38'"><Icon :name="isPicked(item) ? 'check_circle' : 'radio_button_unchecked'" :size="20" :fill="isPicked(item)" /></span>
                <span v-else class="text-outline group-hover/item:text-on-surface-variant transition-colors touch-none cursor-grab active:cursor-grabbing shrink-0 select-none" v-tooltip="T.dragToReorder" @pointerdown="startDrag($event, i)"><Icon name="drag_indicator" :size="20" /></span>
                <span class="-ml-1 text-right text-xs nums text-on-surface-variant shrink-0 whitespace-nowrap" :style="{ width: numWidth }">{{ i + 1 }}</span>
                <!-- 썸네일을 누르면 크게 본다. 행의 고르기(길게 누르기, Ctrl 클릭, 고르는 중의 누르기)가 먼저 받는다(queueArtClick) -->
                <span v-if="item.thumbnail && !picking" data-queue-art role="button" tabindex="0" class="shrink-0 flex rounded-md cursor-zoom-in transition-[filter] effects hover:brightness-90" v-tooltip="T.enlarge" :aria-label="T.enlargeArt" @keydown.enter.prevent="openArt(item)" @keydown.space.prevent="openArt(item)">
                  <TrackArt :track="item" size-class="size-12 rounded-md" :icon-size="24" />
                </span>
                <TrackArt v-else :track="item" size-class="size-12 rounded-md" :icon-size="24" />
                <div class="flex-1 min-w-0">
                  <div class="text-sm font-medium truncate">{{ songTitle(item.title) }}</div>
                  <div class="text-xs text-on-surface-variant truncate flex items-center gap-1">
                    <span class="size-2 rounded-full shrink-0" :style="{ backgroundColor: platformColor(item.platform) }" v-tooltip="text.bot.labels.platform(item.platform)"></span>
                    <span v-if="item.artist" class="truncate">{{ item.artist }}</span>
                    <span v-if="lengthOf(item)" class="nums shrink-0"><template v-if="item.artist">· </template>{{ lengthOf(item) }}</span>
                  </div>
                </div>
                <span v-if="item.autoplay" class="shrink-0 text-tertiary" v-tooltip="T.pickedByAutoplay"><Icon name="auto_awesome" :size="16" fill /></span>
                <button type="button" :class="[iconButton(32, 'quiet'), 'group-hover/item:text-on-surface-variant', picking && 'invisible']" v-tooltip="T.removeSong" :aria-label="T.removeSong" :disabled="!removeAllowed(player, item) || !Number.isInteger(item.entry) || isBusy(`remove:${item.entry}`)" @click="removeTrack(item)"><Icon name="close" :size="20" /></button>
              </div>
            </div>
            <!-- 남은 곡: 받는 동안은 그 자리에 로딩 인디케이터 -->
            <div v-if="player.queue.length < (player.queueTotal ?? 0)" class="h-14 flex items-center justify-center text-xs text-on-surface-variant">
              <LoadingIndicator v-if="moreShown" :size="32" />
              <template v-else>{{ T.moreSongs(player.queueTotal - player.queue.length) }}</template>
            </div>
          </div>
          <div v-else class="flex-1 flex items-center justify-center py-8 text-sm text-on-surface-variant">{{ T.queueEmpty }}</div>
        </Transition>
      </component>
    </div>

    <!-- 정지 확인(M3 대화상자) -->
    <ConfirmDialog v-model="showStopConfirm" icon="stop_circle" :title="text.server.stopConfirm.title" :body="text.server.stopConfirm.body" :confirm-label="P.stop" @confirm="doStop" />
  </div>
</template>

<script setup lang="ts">
import { nextLoopMode } from "../../../src/rules/loop-cycle.ts";
import { iconButton } from "../utils/icon-button.ts";
import { problemText, noticeText } from "../utils/problem.ts";
import { useGuildsStore, onGuildNudge } from "../stores/guilds.ts";
import { notify, notifyProblem } from "../composables/toasts.ts";
import { problemCodeOf, replyOf } from "../utils/request.ts";
import { useScrollFade } from "../composables/scroll-fade.ts";
import { accepts, canRemove as removeAllowed, clockOf, moveTarget, onTrackOf, positionAt, previousEnabled, resync, retime, skipEnabled } from "../utils/playback.ts";
import { reordered } from "../utils/reorder.ts";
import { withReadFields, type PlayerSeen } from "../utils/playback.ts";
import { useSeekBar } from "../composables/seek-bar.ts";
import { useArtSwipe } from "../composables/art-swipe.ts";
import { useBusy } from "../composables/busy.ts";
import { usePointerReorder } from "../composables/pointer-reorder.ts";
import { useQueueSelect } from "../composables/queue-select.ts";
import { slotsOf, useRowWindow } from "../composables/row-window.ts";
import { rem } from "../utils/rem.ts";
import { TOPBAR_BTN, TOPBAR_TEXT_BTN } from "../utils/topbar.ts";
import { PHONE_QUERY, SHORT_QUERY } from "../utils/breakpoints.ts";
import { useOverflowing } from "../composables/overflowing.ts";
import { ref, computed, onMounted, onUnmounted, watch } from "vue";
import { useCloseLayer } from "../composables/close-layer.ts";
import { useRecapAnnounce } from "../composables/recap-announce.ts";
import { useRoute, useRouter } from "vue-router";
import { useElementSize, useMediaQuery } from "@vueuse/core";
import axios from "axios";
import BaseButton from "../components/BaseButton.vue";
import Icon from "../components/BaseIcon.vue";
import MoreMenu from "../components/MoreMenu.vue";
import EmojiGlyph from "../components/EmojiGlyph.vue";
import VolumeIcon from "../components/VolumeIcon.vue";
import VolumeSlider from "../components/VolumeSlider.vue";
import AppWindow from "../shell/AppWindow.vue";
import QueueSheet from "../components/QueueSheet.vue";
import { shell } from "../shell/shell-state.ts";
import PageError from "../components/PageError.vue";
import LoadingIndicator from "../components/LoadingIndicator.vue";
import { useDelayedBusy } from "../composables/delayed-busy.ts";
import ConfirmDialog from "../components/ConfirmDialog.vue";
import TrackArt from "../components/TrackArt.vue";
import { bigArt, noteArt } from "../utils/big-art.ts";
import MarqueeText from "../components/MarqueeText.vue";
import ArtLightbox from "../components/ArtLightbox.vue";
import PlayerActions from "../components/PlayerActions.vue";
import PlayerControls from "../components/PlayerControls.vue";
import QueueAddBox from "../components/QueueAddBox.vue";
import SeekRow from "../components/SeekRow.vue";
import TrackChips from "../components/TrackChips.vue";
import VoiceLockOverlay from "../components/VoiceLockOverlay.vue";
import { platformColor } from "../utils/platform-color.ts";
import { HOLD, NO_ART, prefetchArt, releasePageArt, setPageArt } from "../theme/theme.ts";
import { useArtContent, useArtZoom } from "../theme/art.ts";
import { useVolumeControl } from "../composables/volume-control.ts";
import { formatDuration } from "../../../src/ui/format.ts";
import { knownTotal } from "../../../src/rules/duration-shown.ts";
import { isSkipCategory, type SkipCategory } from "../../../src/rules/sponsor-categories.ts";
import { QUEUE_PAGE, QUEUE_WINDOW_MAX, type AutoplayGenres, type PlayerRead, type PlayerState, type QueuePage, type QueueTrackView } from "../../../src/dashboard/contract/player.ts";
import type { IconName } from "../icons.ts";
import { text } from "../text/index.ts";
const songTitle = (title: string | null | undefined) => text.bot.labels.songTitle(title);
const P = text.player;
const T = text.server;

// 볼륨 버튼(좁은 창, 휴대폰). PlayerActions의 버튼과 같은 모양
const ROUND_BTN = "tap state-layer size-10 shrink-0 rounded-[50%] flex items-center justify-center cursor-pointer motion-toggle active:not-disabled:rounded-[30%] disabled:opacity-38 disabled:cursor-not-allowed";

const route = useRoute();
const router = useRouter();
const guildId = String(route.params.guildId);
// 새 리캡 알림: 리캡 버튼의 점(내 알림 주기로 거른 새 서버 리캡)
const { dot: recapDot } = useRecapAnnounce("guild", guildId);
const serverMenu = computed(() => [{ label: T.serverRecap, icon: "music_history" as const, dot: recapDot.value, select: () => void router.push(`/servers/${guildId}/recap`) }, ...(player.value.hasSettings ? [{ label: T.serverSettings, icon: "tune" as const, select: () => void router.push(`/servers/${guildId}/settings`) }] : [])]);
const loading = ref(true);
const { shown: pageShown, done: pageDone } = useDelayedBusy(loading);
const loadError = ref(""); // 처음 읽기가 실패했다. 기본 상태("곡 없음")를 진짜처럼 보이지 않게 원인과 다시 시도를 표시한다
// 처음 읽기의 실패가 서버가 없거나 멤버가 아니어서다(다시 해도 같다)
const loadGone = ref(false);
const GONE = ["guild-not-found", "no-guild-access"];
// 처음 읽기 전의 모양. 봇이 없는 서버와 같다
const player = ref<PlayerSeen>({ boot: 0, seq: 0, playing: false, paused: false, userPaused: false, heldBy: null, queue: [], queueTotal: 0, currentTrack: null, volume: 100, loop: "off", hasLive: false, botInVoice: false, userInVoice: false, sameVoice: false, hasPlayer: false, canControl: false, canAdd: false, hasSettings: false, autoplayReady: true, userId: "", hasPrevious: false });

// 대기열은 앞에서부터 한 페이지씩 받는다. 서버 응답도 지금 펼쳐 둔 만큼(loadedCount)만 담는다.
const loadedCount = ref(QUEUE_PAGE);
const loadingMore = ref(false);
const { shown: moreShown } = useDelayedBusy(loadingMore);
const queueBoxRef = ref<HTMLElement | null>(null);
// 더 있는 쪽 끝 반 줄(32px)을 흐리게 한다
const queueFade = useScrollFade(queueBoxRef, () => true, 32);
// 조작 응답도 상태를 통째로 담으므로 모든 호출에 창 크기를 담아 보낸다. 안 그러면 목록이 접힌다.
const qs = () => `?queue=${loadedCount.value}`;

const showStopConfirm = ref(false);

// 대기열 드래그(핸들, composables/pointer-reorder). 드래그하는 동안(isDragging)은 받은 서버 대기열을 미룬다
const isDragging = ref(false);
// 드래그하는 동안 받은 서버 대기열. 드래그 중인 필드(대기열)만 미루고(다른 필드는 바로 반영한다) 드래그가 끝나면 반영한다
let heldQueue: Pick<PlayerState, "queue" | "queueTotal"> | null = null;

// 진행 시계: 받은 위치 + 지난 시간(utils/playback). 1초마다 now만 바꾼다
const clock = ref(clockOf(null, 0));
const now = ref(Date.now());
let ticker: ReturnType<typeof setInterval> | undefined;
let nudgeTimer: ReturnType<typeof setTimeout> | undefined;
// 진행 바 요소. 화면마다 SeekRow가 하나라 누를 때 그 요소를 잡는다(grabSeek)
const progressBarRef = ref<HTMLElement | null>(null);

// 응답을 기다리는 조작. 그동안 그 버튼을 끈다
const { isBusy, whileBusy } = useBusy();

// ── 상태 ──────────────────────────────────────────────────────────────────────

// 늦게 온 옛 상태는 버린다(만든 순서). 조작 응답에 없는 읽기 전용 필드(권한, 음성)는 현재 값을 남긴다.
// 대기열을 드래그하는 동안에는 대기열만 미룬다
function applyState(data: PlayerState | PlayerRead) {
  if (!accepts(player.value, data)) return;
  let next = withReadFields(player.value, data);
  if (isDragging.value) {
    heldQueue = { queue: next.queue, queueTotal: next.queueTotal };
    next = { ...next, queue: player.value.queue, queueTotal: player.value.queueTotal };
  } else next = keepTail(next, player.value.queue);
  player.value = next;
  const at = Date.now();
  clock.value = resync(clock.value, clockOf(next, at), at);
  syncLoaded();
}

// 조작, 갱신 응답은 대기열을 앞에서 QUEUE_WINDOW_MAX 곡까지만 담는다. 그보다 많이 받아 둔 화면은 잘린 뒤를 stale 값으로 잠깐 두고
// 다시 받아 바꾼다(그대로 반영하면 목록이 접혀 보던 자리를 잃는다). 그사이 다른 대기열이 들어오면 그쪽이 맞다(queueVersion)
let queueVersion = 0;
function keepTail(next: PlayerSeen, had: QueueTrackView[]): PlayerSeen {
  const version = ++queueVersion;
  const total = next.queueTotal ?? 0;
  if (next.queue.length !== QUEUE_WINDOW_MAX || had.length <= QUEUE_WINDOW_MAX || total <= QUEUE_WINDOW_MAX) return next;
  const want = Math.min(had.length, total);
  void refillTail(want, version);
  // 앞으로 당겨진 곡이 뒤에 겹치지 않게
  const head = new Set(next.queue.map((t) => t.entry));
  return { ...next, queue: [...next.queue, ...had.slice(QUEUE_WINDOW_MAX, want).filter((t) => !head.has(t.entry))] };
}
async function refillTail(want: number, version: number) {
  try {
    const items: QueueTrackView[] = [];
    for (let at = QUEUE_WINDOW_MAX; at < want; at += QUEUE_WINDOW_MAX) {
      const res = await axios.get<QueuePage>(`/api/guilds/${guildId}/player/queue`, { params: { offset: at, limit: Math.min(QUEUE_WINDOW_MAX, want - at) } });
      items.push(...(res.data.items || []));
    }
    if (version !== queueVersion || isDragging.value) return;
    player.value = { ...player.value, queue: [...player.value.queue.slice(0, QUEUE_WINDOW_MAX), ...items] };
    syncLoaded();
  } catch (e) {
    notifyProblem(e, T.failed.queueMore);
  }
}

// 곡이 빠져 큐가 줄면 펼쳐 둔 창도 같이 줄인다. 안 그러면 바닥에 닿아도 더 받을 게 없다고 판단한다.
function syncLoaded() {
  loadedCount.value = Math.max(QUEUE_PAGE, player.value.queue?.length || 0);
}

// 드래그하는 동안에도 받는다(끝에 이어 붙기만 해 드래그 중인 행의 번호는 그대로다. 그래야 놓지 않고 다음 페이지로 끌고 갈 수 있다)
async function loadMore() {
  const total = player.value.queueTotal ?? 0;
  if (loadingMore.value || player.value.queue.length >= total) return;
  loadingMore.value = true;
  try {
    const res = await axios.get<QueuePage>(`/api/guilds/${guildId}/player/queue`, { params: { offset: player.value.queue.length, limit: QUEUE_PAGE } });
    // 받는 사이에 큐가 바뀌었을 수 있다. 지금 길이보다 뒤에 있는 것만 이어 붙인다.
    const fresh = (res.data.items || []).filter((t) => t.index >= player.value.queue.length);
    player.value = { ...player.value, queue: [...player.value.queue, ...fresh], queueTotal: res.data.total };
    syncLoaded();
  } catch (e) {
    notifyProblem(e, T.failed.queueMore);
  } finally {
    loadingMore.value = false;
  }
}

// 바닥에 닿으면 더 받는다
function loadIfAtEnd(el: HTMLElement | null) {
  if (el && el.scrollHeight - el.scrollTop - el.clientHeight < 80) void loadMore();
}
const onQueueScroll = (e: Event) => loadIfAtEnd(e.target as HTMLElement);

// 봇과 다른 채널(또는 음성 밖)이면 서버가 조작을 전부 막는다. 카드를 가려 이유를 먼저 보여준다.
// 서버 관리자는 checkVoice 면제라 canControl이 참이므로 여기 걸리지 않는다.
const channelLocked = computed(() => !player.value.canControl && player.value.botInVoice && !player.value.sameVoice);

async function refresh() {
  try {
    const res = await axios.get<PlayerRead>(`/api/guilds/${guildId}/player${qs()}`);
    applyState(res.data);
    loadError.value = "";
  } catch (e) {
    // 처음 읽기면 화면에 원인을, 그 뒤면 알림으로 보여 준다(지금 화면은 둔다)
    if (loading.value) {
      loadError.value = problemText(e, T.failed.state);
      loadGone.value = GONE.includes(problemCodeOf(replyOf(e)) ?? "");
    } else notifyProblem(e, T.failed.state);
  } finally {
    loading.value = false;
  }
}

function retryLoad() {
  loading.value = true;
  loadError.value = "";
  void refresh();
}

// ── 조작 ─────────────────────────────────────────────────────────────────

// 응답을 기다리는 조작. 응답의 상태를 반영하고, 거절되면 알리고 다시 읽는다
async function send(key: string, path: string, body: object | undefined, fallback: string): Promise<boolean> {
  const done = await whileBusy(key, async () => {
    try {
      applyState((await axios.post<PlayerState>(`/api/guilds/${guildId}/player/${path}${qs()}`, body)).data);
      return true;
    } catch (e) {
      notifyProblem(e, fallback);
      void refresh();
      return false;
    }
  });
  return done === true;
}

// 넘기기, 이전은 누른 때의 곡일 때만 하게 항목 번호를 담는다(그 사이 바뀌면 서버가 거절한다)
const skip = () => send("skip", "skip", onTrackOf(player.value), P.failed.skip);
const previous = () => send("previous", "previous", onTrackOf(player.value), P.failed.previous);
// 휴대폰 앨범 아트를 좌우로 밀어 곡 넘기기
const artSwipeEl = ref<HTMLElement | null>(null);
const artSwipe = useArtSwipe(artSwipeEl, {
  canNext: () => skipEnabled(player.value) && !isBusy("skip"),
  canPrevious: () => previousEnabled(player.value) && !isBusy("previous"),
  next: skip,
  previous,
  current: () => player.value.currentTrack?.entry ?? player.value.currentTrack?.url,
});
const shuffle = () => send("shuffle", "shuffle", undefined, P.failed.shuffle);

// 일시정지는 먼저 바꿔 보여 주고, 거절되면 다시 읽어 되돌린다
function togglePause() {
  if (isBusy("pause")) return;
  // 뒤집는 것은 사람의 멈춤이다. 억제 사유가 남아 있으면 소리는 계속 멈춰 있다
  const userPaused = !player.value.userPaused;
  const paused = userPaused || player.value.heldBy != null;
  const current = player.value.currentTrack;
  clock.value = retime(clock.value, Date.now(), { running: Boolean(current && player.value.playing && !paused) });
  player.value = { ...player.value, userPaused, paused };
  void send("pause", "pause", undefined, P.failed.pause);
}

// 반복도 먼저 바꿔 보여 준다. 다음 모드는 디스코드 반복 버튼과 같은 순환(rules/loop-cycle)이고, 정할 값은 서버가 반환한 상태가 정한다
function cycleLoop() {
  if (isBusy("loop")) return;
  const mode = nextLoopMode(player.value.loop ?? "off");
  player.value = { ...player.value, loop: mode };
  void send("loop", "loop", { mode }, P.failed.loop);
}

// 드래그하는 동안 바로 틀고 드래그 중인 값을 보여 준다(composables/volume-control)
const {
  shown: volumeShown,
  input: volumeInput,
  change: volumeChange,
} = useVolumeControl(
  computed(() => player.value.volume),
  async (level) => {
    const res = await axios.post<PlayerState>(`/api/guilds/${guildId}/player/volume${qs()}`, { volume: level });
    if (res.data?.volume !== undefined) applyState(res.data);
  },
);

// 정지는 응답을 기다리고 서버가 반환한 상태를 쓴다. 봇이 나가 음성 필드도 바뀌므로 한 번 더 읽는다
async function doStop() {
  showStopConfirm.value = false;
  if (await send("stop", "stop", undefined, T.failed.stop)) void refresh();
}

// 빼기는 대기열 ID로(그 사이 대기열이 바뀌어도 그 곡). 한 요청에 QUEUE_WINDOW_MAX 곡까지라 넘으면 나눠 보낸다
async function removeEntries(entries: number[]) {
  for (let at = 0; at < entries.length; at += QUEUE_WINDOW_MAX) {
    applyState((await axios.post<PlayerState>(`/api/guilds/${guildId}/player/queue/remove${qs()}`, { entries: entries.slice(at, at + QUEUE_WINDOW_MAX) })).data);
  }
}

async function removeTrack(track: QueueTrackView) {
  const entry = track.entry;
  if (entry === null || !Number.isInteger(entry)) return;
  await whileBusy(`remove:${entry}`, async () => {
    try {
      await removeEntries([entry]);
    } catch (e) {
      notifyProblem(e, T.failed.remove);
      void refresh();
    }
  });
}

// 대기열에서 여러 곡 골라 빼기

const { selecting: picking, count: pickedCount, isPicked, entries: pickedEntries, clear: clearPicks, rowClick: pickClick, rowContextMenu: pickContextMenu, pressStart, pressMove, cancelPress } = useQueueSelect({ rows: () => player.value.queue, selectable: (t) => Number.isInteger(t.entry) && removeAllowed(player.value, t) });

// 실패하면 고른 것은 그대로 둔다
async function removePicked() {
  const entries = pickedEntries();
  if (entries.length === 0) return;
  await whileBusy("remove-picked", async () => {
    try {
      await removeEntries(entries);
      clearPicks();
    } catch (e) {
      notifyProblem(e, T.failed.removePicked);
      void refresh();
    }
  });
}

// 고르는 동안 Delete는 빼기, Esc는 고르기 취소(입력란에서 누른 키는 그 입력란이 받는다)
function pickKeys(e: KeyboardEvent) {
  if (!picking.value || e.defaultPrevented) return;
  if (e.target instanceof HTMLElement && e.target.closest("input, textarea, [contenteditable=true]")) return;
  if (e.key === "Escape") {
    e.preventDefault();
    clearPicks();
  } else if (e.key === "Delete") {
    e.preventDefault();
    void removePicked();
  }
}
onMounted(() => window.addEventListener("keydown", pickKeys));
onUnmounted(() => window.removeEventListener("keydown", pickKeys));

// ── 대기열 드래그해서 옮기기 ───────────────────────────────────────────────────

// 대기열 행 높이(h-16). 보이는 행만 그리므로 드래그도 이 높이로 순번을 계산한다
const QUEUE_ROW = 4 * rem(1);
const { startDrag, draggedIndex } = usePointerReorder({
  // 놓으면 moveQueue가 위치를 정하고 미뤄 둔 것을 반영한다. end는 그 뒤(놓지 않고 끝난 때도)
  enabled: () => Boolean(player.value.canControl) && !isBusy("move") && !picking.value,
  start: () => (isDragging.value = true),
  end: releaseHeld,
  drop: (from, insertAt) => void moveQueue(from, insertAt),
  rowHeight: () => QUEUE_ROW,
  count: () => player.value.queue.length,
});
// 받은 곡은 다 들고 있고, 그리기만 보이는 행 둘레로(드래그 중인 행은 구간 밖으로 나가도 그려 둔다). 더 받기는 바닥에 닿을 때(onQueueScroll)
const {
  range: queueRange,
  top: queueTop,
  bottom: queueBottom,
} = useRowWindow({
  el: queueBoxRef,
  rowHeight: () => QUEUE_ROW,
  total: () => player.value.queue.length,
  have: () => ({ from: 0, count: player.value.queue.length }),
  keep: () => draggedIndex.value,
});
const queueSlots = computed(() => slotsOf(queueRange.value, 0, player.value.queue, (t, i) => t.entry ?? `i${i}`).filter((slot) => slot.row !== null));

// 드래그가 끝났다(놓음, 취소). 드래그하는 동안 미뤄 둔 서버 대기열을 반영한다
function releaseHeld() {
  isDragging.value = false;
  if (heldQueue) {
    player.value = keepTail({ ...player.value, ...heldQueue }, player.value.queue);
    heldQueue = null;
    syncLoaded();
  }
  // 바닥에서 놓았으면 스크롤 이벤트가 다시 오지 않으므로 여기서 본다
  loadIfAtEnd(queueBoxRef.value);
}

// 놓은 위치는 드래그하는 동안 본 목록 기준이다. 미뤄 둔 서버 대기열을 반영하기 전에 정한다
async function moveQueue(from: number, insertAt: number) {
  const queue = player.value.queue;
  const target = moveTarget(queue, from, insertAt, player.value.queueTotal ?? queue.length);
  releaseHeld();
  if (target === "same") return;
  if (target === "partial") return notify({ ...T.moveNeedsAll, severity: "warning" });
  if (target === "unknown") return refresh();
  // 응답을 기다리는 동안 옮긴 순서로 보여 준다. 거절되면 다시 읽어 서버 순서로 돌린다
  player.value = { ...player.value, queue: reordered(queue, from, insertAt) };
  await send("move", "queue/move-entry", target, T.failed.move);
}

// ── 계산 값 ──────────────────────────────────────────────────────────────────

const isLive = computed(() => !!player.value.currentTrack?.isLive);
// 길이를 알아야 위치를 옮길 수 있다. 라이브에는 실시간밖에 없어 옮길 위치가 없다.
const seekable = computed(() => (player.value.currentTrack?.duration ?? 0) > 0 && !isLive.value);
// 진행 바(위치, 구간, 하이라이트, 위치 이동)의 분모. 글자로 보이는 길이(duration)는 실제 음원과 몇 초 다를 수 있어 아는 동안은 음원 길이로 그린다
const barLength = computed(() => player.value.currentTrack?.length || player.value.currentTrack?.duration || 0);

// 탐색 막대(composables/seek-bar). 놓은 위치를 먼저 보여 주고 보낸다. 거절되면 다시 읽어 핸들이 서버 위치로 돌아간다
const seekBar = useSeekBar({
  el: progressBarRef,
  duration: () => barLength.value,
  enabled: () => seekable.value && Boolean(player.value.canControl),
  entry: () => player.value.currentTrack?.entry ?? null,
  send: (sec, entry) => {
    clock.value = retime(clock.value, Date.now(), { at: sec });
    void send("seek", "seek", { position: sec, ...(Number.isInteger(entry) ? { onTrack: entry } : {}) }, P.failed.seek);
  },
});
const isScrubbing = seekBar.dragging;
function grabSeek(e: PointerEvent) {
  progressBarRef.value = e.currentTarget as HTMLElement;
  seekBar.onPointerDown(e);
}
const displayTime = computed(() => (isScrubbing.value ? seekBar.value.value : positionAt(clock.value, now.value)));

// 재생 중일 때 진행 바가 1초에 나아가는 %(막대가 그 사이를 자동으로 채운다)
const progressRate = computed(() => (clock.value.running && seekable.value && !isScrubbing.value ? 100 / (barLength.value || 1) : 0));
const progressPct = computed(() => (barLength.value ? Math.min((displayTime.value / barLength.value) * 100, 100) : 0));

// 카테고리 → SponsorBlock 공식 색상 CSS 변수명 매핑
const SB_COLOR_VAR: Record<SkipCategory, string> = {
  sponsor: "sponsor",
  selfpromo: "selfpromo",
  interaction: "interaction_reminder",
  intro: "intro",
  outro: "endcards",
  preview: "preview",
  hook: "hook",
  music_offtopic: "nonmusic",
  filler: "tangents",
};

// SponsorBlock 자동 스킵 구간 → 진행바 상 위치(%) + 카테고리별 공식 색상. 하이라이트 지점도 %로.
const sponsorMarkers = computed(() => {
  const t = player.value.currentTrack;
  const dur = barLength.value;
  if (!dur || !Array.isArray(t?.sponsorSegments)) return [];
  return t.sponsorSegments.map((s) => {
    const left = Math.max(0, Math.min(100, (s.start / dur) * 100));
    const right = Math.max(0, Math.min(100, (s.end / dur) * 100));
    const cat = (s.categories && s.categories[0]) || "music_offtopic";
    const label = (s.categories && s.categories.length ? s.categories : [cat]).map((id) => text.bot.sponsor.category(id)).join(", ");
    return { left, width: Math.max(0.4, right - left), color: `var(--category-${isSkipCategory(cat) ? SB_COLOR_VAR[cat] : "nonmusic"}-color)`, label };
  });
});
const highlightMarker = computed(() => {
  const t = player.value.currentTrack;
  const dur = barLength.value;
  const h = t?.highlightAt;
  if (!dur || h === null || h === undefined) return null;
  return Math.max(0, Math.min(100, (h / dur) * 100));
});
// 진행 줄(SeekRow): 시간 글, 막대. 라이브의 경과 시간은 곡 안의 위치가 아니라 붙어 있은 시간이라 표식으로 대신한다
const timeText = computed(() => (!track.value ? "--:--" : isLive.value ? P.live : formatDuration(displayTime.value, "0:00")));
const lengthText = computed(() => formatDuration(track.value?.duration, "--:--"));
const seekView = computed(() => ({ value: track.value ? progressPct.value : 0, rate: progressRate.value, markers: sponsorMarkers.value, highlight: highlightMarker.value, handle: Boolean(track.value) && seekable.value && Boolean(player.value.canControl), dragging: isScrubbing.value }));

// 하이라이트로 가기. 누른 때의 곡일 때만
function jumpToHighlight() {
  const h = player.value.currentTrack?.highlightAt;
  if (h === null || h === undefined) return;
  clock.value = retime(clock.value, Date.now(), { at: h });
  void send("highlight", "highlight", onTrackOf(player.value), T.failed.highlight);
}

// 앨범 아트 크게 보기(ArtLightbox). 대기열 곡의 썸네일을 눌렀으면 그 곡(artTrack), 아니면 지금 곡
const artOpen = ref(false);
const artTrack = ref<QueueTrackView | null>(null);
function openArt(item: QueueTrackView | null) {
  artTrack.value = item;
  artOpen.value = true;
}
// 고르기가 쓰지 않은 행 클릭이 썸네일 위면 크게 본다
function queueArtClick(e: MouseEvent, item: QueueTrackView) {
  if (e.target instanceof Element && e.target.closest("[data-queue-art]")) openArt(item);
}
// 크게 보기가 띠를 뺀 비율로 보이게 내용의 비율을 잰다(theme/art)
const artContent = useArtContent(() => (artTrack.value ?? player.value.currentTrack)?.thumbnail);

const track = computed(() => player.value.currentTrack);
// 지금 곡의 앨범 아트. 불러오지 못하면(곡이 바뀐 뒤 늦게 불린 썸네일 등) 아이콘으로
const brokenArt = ref<string | null>(null);
const artShown = computed(() => (track.value?.thumbnail && track.value.thumbnail !== brokenArt.value ? track.value.thumbnail : null));
// 휴대폰 앨범 아트 띠의 세 칸. 미는 동안(holding)은 시작한 때의 것을 붙잡아 둔다(곡이 먼저 바뀌어도 미끄러지는 앨범 아트가 바뀌지 않게)
const liveArt = computed(() => ({ now: artShown.value, next: player.value.queue?.[0]?.thumbnail ?? null, previous: player.value.previousThumbnail ?? null, hasNext: skipEnabled(player.value), hasPrevious: previousEnabled(player.value) }));
const heldArt = ref<typeof liveArt.value | null>(null);
watch(
  () => artSwipe.holding.value,
  (held) => (heldArt.value = held ? { ...liveArt.value } : null),
);
const art = computed(() => heldArt.value ?? liveArt.value);
// 큰 칸은 늘려 그리지 않게 출처의 큰 이미지를 쓴다
const phoneArt = computed(() => ({ now: bigArt(art.value.now, "large"), next: bigArt(art.value.next, "large"), previous: bigArt(art.value.previous, "large") }));
const deskArt = computed(() => bigArt(artShown.value, "standard"));
// 위아래 검은 띠는 키워서 감춘다
const nowZoom = useArtZoom(() => phoneArt.value.now, true);
const nextZoom = useArtZoom(() => phoneArt.value.next, true);
const previousZoom = useArtZoom(() => phoneArt.value.previous, true);
const deskZoom = useArtZoom(() => deskArt.value, true);
// 옆 칸까지의 거리. 화면이 넓으면 옆 칸을 화면 끝보다 조금 밖에 둔다(그림자가 화면 끝에 번져 들어오지 않게)
const ART_STEP = { "--art-step": "max(100% + 2.5rem, (100cqw + 100%) / 2 + 2.5rem)" };
// 낮은 화면(가로)의 넘기기. 앨범 아트 오른쪽에 글, 조작이 있어 왼쪽으로만 움직인다.
// 다음 곡은 지금 앨범 아트 뒤에서 커지며 나타나고, 이전 곡은 왼쪽에서 들어오며 지금 앨범 아트는 뒤로 물러난다.
// 진행은 미는 거리 ÷ 옆 칸까지의 거리다
const STACK_GAP_REM = 2.5;
const STACK_SCALE = 0.08;
const stack = computed(() => {
  const dx = artSwipe.dx.value;
  const width = artSwipeEl.value?.offsetWidth || 300;
  const toPrevious = dx > 0;
  const p = Math.min(1, Math.abs(dx) / (toPrevious ? width + rem(STACK_GAP_REM) : width));
  return {
    now: toPrevious ? { scale: 1 - STACK_SCALE * p, opacity: 1 - p } : { translate: `${dx}px 0` },
    next: { opacity: dx < 0 ? p : 0, scale: 1 - STACK_SCALE * (1 - p) },
    // 쉴 때는 숨긴다(왼쪽 빈 곳이 좁으면 가장자리가 보인다). 들어오는 동안은 물러나는 지금 앨범 아트 위에 둔다
    previous: { translate: `calc(${toPrevious ? dx : 0}px - 100% - ${STACK_GAP_REM}rem) 0`, opacity: toPrevious ? 1 : 0, zIndex: toPrevious ? 1 : undefined },
  };
});
const stackMotion = computed(() => (artSwipe.animating.value ? "transition-[translate,scale,opacity] duration-250 ease-smooth" : ""));
const ART_SIDE = "absolute inset-0 rounded-(--r-window) overflow-hidden bg-surface-container-high text-on-surface-variant flex items-center justify-center shadow-[0_2px_6px_rgb(0_0_0/0.2),0_8px_24px_rgb(0_0_0/0.15)]";
// 지금 곡을 내가 넣었는지(출처 배지의 "내가 넣은 곡")
const mine = computed(() => track.value?.requestedBy?.id === player.value.userId);
// 가림막은 곡이 있을 때만. 곡이 없으면 가릴 조작이 없다
const locked = computed(() => Boolean(track.value) && channelLocked.value);

// 휴대폰 볼륨 말풍선
const volumeOpen = ref(false);

// 휴대폰 아래 줄의 볼륨 막대. 줄이 넓으면 늘 펼쳐 두고(volumeInline), 좁으면 누를 때 펼친다(volumeExpand). 손대지 않으면 3초 뒤, 바깥을 누르면 접는다
const volRowEl = ref<HTMLElement | null>(null);
const { width: volRowWidth } = useElementSize(volRowEl);
const volumeInline = computed(() => volRowWidth.value >= 400);
const volumeExpand = ref(false);
let volumeTimer = 0;
function volumeTouched() {
  volumeExpand.value = true;
  clearTimeout(volumeTimer);
  volumeTimer = window.setTimeout(() => (volumeExpand.value = false), 3000);
}
function volumeOutside(e: PointerEvent) {
  if (volumeExpand.value && !volRowEl.value?.contains(e.target as Node)) volumeExpand.value = false;
}
onMounted(() => document.addEventListener("pointerdown", volumeOutside, true));
onUnmounted(() => {
  document.removeEventListener("pointerdown", volumeOutside, true);
  clearTimeout(volumeTimer);
});

// 휴대폰: 큰 앨범 아트 플레이어 + 대기열 바텀 시트(스포티파이식)
const isPhone = useMediaQuery(PHONE_QUERY);
// 낮은 화면(휴대폰 가로): 플레이어를 앨범 아트 | 나머지 2열로
const short = useMediaQuery(SHORT_QUERY);
const sheetMode = computed(() => isPhone.value);
// 휴대폰은 플레이어가 바탕화면 높이에 딱 맞고 스크롤하지 않으므로 바탕화면이 스크롤바 자리를 비워 두지 않게 한다(앨범 아트가 가운데에 오게)
watch(sheetMode, (on) => (shell.fitsDesk = on), { immediate: true });
onUnmounted(() => (shell.fitsDesk = false));
// 시트가 접혔을 때 헤더에 보이는 다음 곡
const nextTitle = computed(() => (player.value.queue[0] ? songTitle(player.value.queue[0].title) : ""));
useCloseLayer(volumeOpen, () => (volumeOpen.value = false));

// 헤더 아래 한 줄: 나와 봇의 음성 채널
const voiceLine = computed((): { icon: IconName; text: string } => {
  const p = player.value;
  if (p.sameVoice) return { icon: "headphones", text: T.voice.same };
  if (p.botInVoice) return { icon: "headset_off", text: p.userInVoice ? T.voice.botElsewhere : T.voice.botInVoice };
  return { icon: "bedtime", text: p.userInVoice ? T.voice.userOutside : T.voice.resting };
});

// 자동재생: 지금 장르는 재생 상태가 담는다. 장르 목록은 메뉴를 처음 열 때 불러온다(디스코드 장르 메뉴와 같은 것)
const autoplayGenre = computed(() => player.value.autoplayGenre ?? null);
const autoplayGenreLabel = computed(() => player.value.autoplayGenreLabel ?? null);
const genres = ref<AutoplayGenres["genres"]>([]);
const genreMenu = ref(false);
useCloseLayer(genreMenu, () => (genreMenu.value = false));
// 장르 메뉴를 위로 열지(버튼 아래 공간이 메뉴 높이 320px + 여유보다 좁으면)
const genreMenuUp = ref(false);
async function toggleGenreMenu(e: MouseEvent) {
  if (!genreMenu.value) {
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    genreMenuUp.value = window.innerHeight - r.bottom < 340 && r.top > window.innerHeight - r.bottom;
    if (!genres.value.length) {
      try {
        genres.value = (await axios.get<AutoplayGenres>(`/api/guilds/${guildId}/autoplay/genres`)).data.genres;
      } catch (err) {
        return notifyProblem(err, T.failed.genres);
      }
    }
  }
  genreMenu.value = !genreMenu.value;
}
const genreMenuEl = ref<HTMLElement | null>(null);
const genreOverflowing = useOverflowing(genreMenuEl);
// genre가 null이면 끈다
function setAutoplay(genre: string | null) {
  genreMenu.value = false;
  void send("autoplay", "autoplay", { genre }, genre ? T.failed.autoplayOn : T.failed.autoplayOff);
}
const pickGenre = (name: string) => setAutoplay(name);

// 대기열 번호 열 폭: 받은 곡의 가장 큰 번호의 자릿수(두 자리 이상)만큼. 스크롤해도 모든 행이 같은 폭이라 제목이 나란하다
const numWidth = computed(() => `${Math.max(2, String(player.value.queue.length).length) + 0.5}ch`);

// 대기열 합계. 다 받았을 때만(일부만 받았으면 합계가 틀린다), 모르는 곡이 있으면 이상, 아는 길이가 없으면 칸을 뺀다(디스코드 /nowplaying과 같다)
const queueLength = computed(() => {
  const p = player.value;
  if (p.queue.length < (p.queueTotal ?? 0)) return null;
  const { seconds, partial } = knownTotal(p.queue);
  return seconds > 0 ? T.queueLength(formatDuration(seconds, ""), partial) : null;
});
// 대기열 곡의 길이 칸. 라이브는 표식, 모르면 칸을 뺀다(디스코드 대기열과 같다)
const lengthOf = (item: { duration: number; isLive: boolean; upcoming: boolean }) => (item.isLive ? (item.upcoming ? P.upcoming : P.live) : formatDuration(item.duration, "") || null);

// 다음 곡의 앨범 아트를 미리 읽어 둔다. 곡이 넘어가는 순간 색이 바로 옮겨 간다(theme)
watch(
  () => player.value.queue[0]?.thumbnail,
  (url) => prefetchArt(url),
  { immediate: true },
);

// 이 서버의 곡이 화면 색, 배경화면이 된다(theme). 처음 읽는 동안은 지금 색을 붙잡아 둔다(서버를 옮길 때 다른 색을 들르지 않게)
const artOwner = Symbol("server");
watch(
  () => (loading.value ? HOLD : (player.value.currentTrack?.thumbnail ?? NO_ART)),
  (url) => setPageArt(artOwner, url),
  { immediate: true },
);

// 실시간 신호는 탭의 목록 연결 하나에서 받는다(stores/guilds). 이 서버의 신호, 어느 서버인지 모르는 신호(끊긴 뒤 따라잡기, 끊긴 동안의 주기 읽기)면 다시 읽는다.
// 연달아 조작하면 신호도 연달아 온다. 합쳐서 한 번만 다시 읽는다
const guilds = useGuildsStore();
let offNudge: (() => boolean) | null = null;
onMounted(() => {
  void refresh();
  guilds.subscribe();
  offNudge = onGuildNudge((changed) => {
    if (changed && changed !== guildId) return;
    clearTimeout(nudgeTimer);
    nudgeTimer = setTimeout(refresh, 600);
  });
  ticker = setInterval(() => (now.value = Date.now()), 1000);
});
onUnmounted(() => {
  releasePageArt(artOwner);
  offNudge?.();
  guilds.unsubscribe();
  clearInterval(ticker);
  clearTimeout(nudgeTimer);
});
</script>
