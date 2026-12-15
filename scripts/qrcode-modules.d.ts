declare module "qrcode/lib/core/qrcode.js" {
  const QRCodeCore: {
    create(text: string, options: { errorCorrectionLevel: string }): unknown;
  };
  export default QRCodeCore;
}

declare module "qrcode/lib/renderer/terminal.js" {
  const TerminalRenderer: {
    render(data: unknown, options: { small: boolean }): string;
  };
  export default TerminalRenderer;
}
