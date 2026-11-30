<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from "vue";
import type { ComponentType } from "react";
import type { Root } from "react-dom/client";

const props = defineProps<{
  loader: () => Promise<{ default: ComponentType<Record<string, unknown>> }>;
  componentProps?: Record<string, unknown>;
  minHeightClass?: string;
}>();

const containerRef = ref<HTMLElement | null>(null);

let root: Root | null = null;
let loadedComponent: ComponentType<Record<string, unknown>> | null = null;
let createElementFn: typeof import("react").createElement | null = null;
let disposed = false;

function renderReactTree(): void {
  if (!root || !loadedComponent || !createElementFn) return;
  root.render(createElementFn(loadedComponent, props.componentProps ?? {}));
}

onMounted(async () => {
  const [reactMod, domMod, compMod] = await Promise.all([
    import("react"),
    import("react-dom/client"),
    props.loader(),
  ]);
  if (disposed || !containerRef.value) return;
  createElementFn = reactMod.createElement;
  loadedComponent = compMod.default;
  root = domMod.createRoot(containerRef.value);
  renderReactTree();
});

watch(
  () => props.componentProps,
  () => {
    renderReactTree();
  },
  { deep: true },
);

onBeforeUnmount(() => {
  disposed = true;
  if (root) {
    root.unmount();
    root = null;
  }
});
</script>

<template>
  <div ref="containerRef" class="w-full" :class="minHeightClass" />
</template>
