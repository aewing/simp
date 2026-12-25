export const GET = () => ({
  body: {
    a: "A",
    b: "B",
    html: `<img src="x" onerror='alert(1)'></script>`,
    list: [{ name: "one" }, { name: "two" }],
    numbers: [0, 1],
    none: [],
    template: "{{ d.a }} %title%",
    dollar: "$& $1 $$",
  },
});
