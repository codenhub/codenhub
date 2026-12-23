<script setup>
const props = defineProps({ tasks: Array });
</script>

<template lang="pug">
section#board.board
  h2.board-title Tasks
  ul.tasks
    li.task(v-for="task in props.tasks" :key="task.id" :class="{ 'is-done': task.done }")
      input(type="checkbox" :checked="task.done")
      | {{ task.name }}
  button.button.button-primary(@click="$emit('add')") Add
</template>
