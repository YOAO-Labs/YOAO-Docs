<script setup lang="ts">
import { MotionConfig } from "motion-v";
import HomeHero from "./home/HomeHero.vue";
import HomeCapabilities from "./home/HomeCapabilities.vue";
import HomeTerminal from "./home/HomeTerminal.vue";
import HomeArchitecture from "./home/HomeArchitecture.vue";
import HomeDocsIndex from "./home/HomeDocsIndex.vue";
</script>

<template>
  <MotionConfig reduced-motion="user">
    <div class="docs-home yoao-home yoao-ui min-h-screen antialiased">
      <main>
        <HomeHero />
        <HomeCapabilities />
        <HomeTerminal />
        <HomeArchitecture />
        <HomeDocsIndex />
      </main>
    </div>
  </MotionConfig>
</template>
