/**
 * Texto que entra no prompt como DADO (tela, documentação, conteúdo de torcedor) não pode abrir nem fechar marca:
 * `<` e `>` viram aspas angulares, e nenhuma marca sobrevive, nem aninhada. Assim um `</tela>` escrito na página (um
 * comentário de torcedor na fila de moderação, um nome de time) não sai do bloco de dados nem vira instrução (#2065).
 */
export const escapeMarks = (text: string) => text.replace(/</g, '\u2039').replace(/>/g, '\u203a');
