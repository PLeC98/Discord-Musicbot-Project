<!-- 넓은 화면에서 리캡 이야기 무대 뒤를 덮는 배경화면. 지금 쪽 그림을 크게 흐려 깔고, 쪽이 바뀌면 겹쳐 바뀐다(하이퍼랜드의 흐린 배경화면 위에 뜬 창처럼).
     그림이 없으면 무대 색의 빛만. 휴대폰에서는 무대가 화면을 덮어 그리지 않는다 -->
<template>
  <div class="absolute inset-0 overflow-hidden bg-black pointer-events-none" aria-hidden="true">
    <TransitionGroup enter-from-class="opacity-0" leave-to-class="opacity-0" enter-active-class="transition-opacity duration-700 ease-smooth" leave-active-class="transition-opacity duration-700 ease-smooth">
      <img v-if="art" :key="art" :src="art" alt="" class="absolute inset-[-10%] size-[120%] object-cover blur-[80px] saturate-150 opacity-70" />
    </TransitionGroup>
    <div class="absolute inset-0" :style="{ background: 'radial-gradient(60% 70% at 50% 50%, color-mix(in oklab, var(--md-primary) 22%, transparent), transparent 70%)' }"></div>
    <div class="absolute inset-0 bg-black/45"></div>
  </div>
</template>

<script setup lang="ts">
/** art: 지금 쪽의 그림(없으면 null) */
defineProps<{ art: string | null }>();
</script>
