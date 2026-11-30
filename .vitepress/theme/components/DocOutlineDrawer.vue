<script setup lang="ts">
import { nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { useRoute } from "vitepress";
import { ListTree, X } from "lucide-vue-next";

interface OutlineItem {
  id: string;
  title: string;
  level: 2 | 3;
}

const route = useRoute();
const open = ref(false);
const items = ref<OutlineItem[]>([]);
const activeId = ref<string>("");
const rootRef = ref<HTMLElement | null>(null);

function extractHeadingTitle(el: Element): string {
  const clone = el.cloneNode(true) as HTMLElement;
  for (const anchor of clone.querySelectorAll(".header-anchor")) anchor.remove();
  return (clone.textContent ?? "").replace(/\s+/g, " ").trim();
}

function collectHeadings(): void {
  const doc = document.querySelector(".vp-doc");
  if (!doc) {
    items.value = [];
    return;
  }
  const collected: OutlineItem[] = [];
  for (const el of doc.querySelectorAll("h2[id], h3[id]")) {
    const id = el.getAttribute("id");
    if (!id) continue;
    const title = extractHeadingTitle(el);
    if (!title) continue;
    collected.push({
      id,
      title,
      level: el.tagName === "H3" ? 3 : 2,
    });
  }
  items.value = collected;
  updateActiveHeading();
}

function updateActiveHeading(): void {
  if (!items.value.length) {
    activeId.value = "";
    return;
  }
  const offset = 112;
  let current = items.value[0].id;
  for (const item of items.value) {
    const el = document.getElementById(item.id);
    if (!el) continue;
    if (el.getBoundingClientRect().top <= offset) {
      current = item.id;
    } else {
      break;
    }
  }
  activeId.value = current;
}

function toggle(): void {
  if (!open.value) updateActiveHeading();
  open.value = !open.value;
}

function close(): void {
  open.value = false;
}

function handlePointerDown(event: PointerEvent): void {
  if (!open.value) return;
  const target = event.target as Node | null;
  if (rootRef.value && target && !rootRef.value.contains(target)) {
    close();
  }
}

function handleKeydown(event: KeyboardEvent): void {
  if (open.value && event.key === "Escape") {
    event.preventDefault();
    close();
  }
}

onMounted(() => {
  void nextTick(collectHeadings);
  document.addEventListener("pointerdown", handlePointerDown);
  window.addEventListener("keydown", handleKeydown);
  window.addEventListener("scroll", updateActiveHeading, { passive: true });
});

watch(
  () => route.path,
  () => {
    open.value = false;
    void nextTick(collectHeadings);
  },
);

onBeforeUnmount(() => {
  document.removeEventListener("pointerdown", handlePointerDown);
  window.removeEventListener("keydown", handleKeydown);
  window.removeEventListener("scroll", updateActiveHeading);
});
</script>

<template>
  <div v-if="items.length > 0" ref="rootRef" class="doc-outline-drawer">
    <button
      type="button"
      data-doc-outline-toggle
      class="doc-outline-trigger"
      :aria-expanded="open ? 'true' : 'false'"
      aria-controls="yoao-doc-outline-popover"
      @click="toggle"
    >
      <X v-if="open" :size="13" aria-hidden="true" />
      <ListTree v-else :size="13" aria-hidden="true" />
      <span>本页大纲</span>
    </button>

    <nav
      v-if="open"
      id="yoao-doc-outline-popover"
      data-doc-outline-popover
      class="doc-outline-popover"
      aria-label="本页内容大纲"
    >
      <div class="doc-outline-popover-header">
        <span>本页内容</span>
        <span class="doc-outline-count">{{ items.length }}</span>
      </div>
      <ul class="doc-outline-list">
        <li v-for="item in items" :key="item.id">
          <a
            :href="`#${item.id}`"
            class="doc-outline-link"
            :class="{
              'is-nested': item.level === 3,
              'is-active': activeId === item.id,
            }"
            @click="close"
          >
            {{ item.title }}
          </a>
        </li>
      </ul>
    </nav>
  </div>
</template>

<style scoped>
.doc-outline-drawer {
  display: none;
}

@media (min-width: 960px) {
  .doc-outline-drawer {
    position: fixed;
    top: calc(var(--vp-nav-height, 64px) + 14px);
    right: 24px;
    z-index: 25;
    display: flex;
    flex-direction: column;
    align-items: flex-end;
  }
}

.doc-outline-trigger {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 30px;
  padding: 0 11px;
  border: 1px solid var(--yoao-border);
  border-radius: var(--yoao-radius-sm);
  background: var(--yoao-nav-bg);
  backdrop-filter: blur(12px);
  -webkit-backdrop-filter: blur(12px);
  color: var(--yoao-fg-muted);
  font-family: var(--docs-font-mono);
  font-size: 11.5px;
  line-height: 1;
  cursor: pointer;
  transition:
    color 0.16s ease,
    border-color 0.16s ease,
    background-color 0.16s ease;
}

.doc-outline-trigger:hover,
.doc-outline-trigger[aria-expanded="true"] {
  color: var(--yoao-fg);
  border-color: var(--yoao-border-strong);
  background: var(--yoao-surface);
}

.doc-outline-trigger:focus-visible {
  outline: 2px solid var(--yoao-accent);
  outline-offset: 2px;
}

.doc-outline-popover {
  margin-top: 8px;
  width: 248px;
  max-height: calc(100vh - var(--vp-nav-height, 64px) - 88px);
  overflow-y: auto;
  border: 1px solid var(--yoao-border);
  border-radius: var(--yoao-radius);
  background: var(--yoao-surface);
  box-shadow: var(--yoao-shadow-md);
  padding: 10px 8px;
}

.doc-outline-popover-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 2px 10px 8px;
  margin-bottom: 6px;
  border-bottom: 1px solid var(--yoao-divider);
  font-family: var(--docs-font-mono);
  font-size: 10.5px;
  letter-spacing: 0.06em;
  text-transform: uppercase;
  color: var(--yoao-fg-subtle);
}

.doc-outline-count {
  font-variant-numeric: tabular-nums;
}

.doc-outline-list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.doc-outline-link {
  display: block;
  padding: 5px 10px;
  border-radius: 4px;
  border-left: 1.5px solid transparent;
  color: var(--yoao-fg-muted);
  font-size: 12.5px;
  line-height: 1.45;
  text-decoration: none;
  overflow-wrap: anywhere;
  transition:
    color 0.14s ease,
    background-color 0.14s ease,
    border-color 0.14s ease;
}

.doc-outline-link.is-nested {
  padding-left: 20px;
  font-size: 12px;
  color: var(--yoao-fg-subtle);
}

.doc-outline-link:hover {
  color: var(--yoao-fg);
  background: var(--yoao-accent-soft);
}

.doc-outline-link.is-active {
  color: var(--yoao-fg);
  font-weight: 500;
  border-left-color: var(--yoao-fg);
  background: var(--yoao-accent-soft);
}
</style>
