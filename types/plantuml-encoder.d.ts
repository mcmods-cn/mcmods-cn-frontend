declare module "plantuml-encoder" {
  const plantumlEncoder: {
    encode(source: string): string;
  };

  export default plantumlEncoder;
}

// The browser build uses a different deflater and can produce a different URL.
declare module "plantuml-encoder/dist/plantuml-encoder.js" {
  export { default } from "plantuml-encoder";
}
