const { BotAdapter } = require('../adapter');

/**
 * Adapter placeholder — não executa nenhum bot real.
 *
 * Marca o pedido como "manual" para que o operador receba o alerta no painel
 * e processe manualmente enquanto o adapter definitivo não está plugado.
 *
 * Quando o Igor alinhar qual vai ser o sistema-alvo (ex: consulta em site X,
 * integração com API Y, etc.), cria-se um novo arquivo em ./providers/ e
 * troca-se BOT_ADAPTER no .env.
 */
class PlaceholderAdapter extends BotAdapter {
  async process(order, ctx) {
    ctx.logEvent('bot.placeholder', 'adapter placeholder — aguardando definição do alvo. Marcando como manual.');
    return {
      success: false,
      retry: false,
      error: 'Adapter não configurado — processar manualmente',
      meta: { adapter: 'placeholder' },
    };
  }
}

module.exports = PlaceholderAdapter;
