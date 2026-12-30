/** Lets the opening wait for the page's own 3D scene, and the scene wait for the curtain. */
const building = new Set<Promise<unknown>>();
let raise = () => {};
export const curtainUp = new Promise<void>((done) => { raise = done; });
export const liftCurtain = () => raise();
export function hold(work: Promise<unknown>) {
  building.add(work);
  void work.catch(() => {}).then(() => building.delete(work));
}
/** Resolves when every scene now being built is ready, or after `most` milliseconds. */
export const built = (most: number) => Promise.race([
  Promise.allSettled([...building]),
  new Promise((done) => setTimeout(done, most)),
]);
