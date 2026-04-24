/**
 * Interface base para qualquer bot de fulfillment.
 *
 * Cada adapter concreto herda e implementa `process(order, ctx)`.
 *
 * Contrato de retorno:
 *   {
 *     success: boolean,
 *     reportPath?: string,   // path relativo do PDF gerado em ./data/reports/
 *     error?: string,        // mensagem curta em caso de falha
 *     meta?: object,         // qualquer coisa útil pra log (http status, tempo, etc.)
 *     retry?: boolean        // se true, o runner vai tentar de novo respeitando BOT_RETRY_MAX
 *   }
 */
class BotAdapter {
  constructor(settings) {
    this.settings = settings || {};
  }

  /**
   * @param {Object} order - linha da tabela `orders`
   * @param {Object} ctx   - { logEvent(type, msg, payload), reportsDir, settings }
   */
  async process(order, ctx) {
    throw new Error('BotAdapter.process() não implementado');
  }
}

module.exports = { BotAdapter };
