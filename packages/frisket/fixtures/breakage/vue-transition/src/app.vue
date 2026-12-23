<script setup>
import { ref } from "vue";

const open = ref(false);
const items = ref([1, 2, 3]);
const back = ref(false);
</script>

<template>
  <button
    class="toggle"
    @click="
      open = !open;
      back = !back;
    "
  >
    Menu
  </button>
  <Transition
    enter-active-class="transition duration-200 ease-out"
    enter-from-class="opacity-0 scale-95"
    enter-to-class="opacity-100 scale-100"
    leave-active-class="transition duration-75 ease-in"
    leave-from-class="opacity-100 scale-100"
    leave-to-class="opacity-0 scale-95"
  >
    <div v-if="open" class="menu">Settings</div>
  </Transition>
  <Transition name="fade">
    <p v-show="open" class="hint">Pick one</p>
  </Transition>
  <TransitionGroup name="list" tag="ul">
    <li v-for="item in items" :key="item">{{ item }}</li>
  </TransitionGroup>
  <Transition>
    <span v-if="open">Saved</span>
  </Transition>
  <Transition :name="back ? 'slide-right' : 'slide-left'">
    <p :key="items.length">{{ items.length }} left</p>
  </Transition>
</template>
