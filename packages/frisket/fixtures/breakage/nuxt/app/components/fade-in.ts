export default defineComponent({
  setup(_, { slots }) {
    return () => h(Transition, { name: "fade", appear: true }, () => h("p", { class: "intro" }, slots.default?.()));
  },
});
