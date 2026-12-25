class Point {
  x = 1;
  get hidden() {
    return "getter";
  }
}

export const GET = () => ({
  body: { date: new Date(0), missing: undefined, point: new Point(), nan: NaN },
});
