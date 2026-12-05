# Verificação de idade (Didit)

Módulo `age_verification` (#1109, épico #1103). A Galaxie verifica a idade do torcedor (e do responsável, no Brasil) pela Didit. Este runbook junta o que precisa estar certo na conta do provedor e no painel antes de ligar o módulo para um cliente.

## Aviso v2 (#1855)

O aviso do widget (`<AgeCheck>`) e o da página do responsável dizem quem oferece a verificação (o nome do cliente), que a Didit faz a verificação **na União Europeia**, que só o resultado fica guardado e que o rosto não é obrigatório. A caixa de consentimento (#1113) diz que são dados biométricos, quem os trata (a Didit, contratada pela Galaxie Sports para o cliente), a finalidade (estimar se tem 18 anos ou mais), que podem ser tratados fora do país e que a pessoa pode desistir; o caminho só com documento aparece com o mesmo peso e a caixa nunca vem marcada. A versão do consentimento gravada na prova é `v3` (`AGE_CHECK_CONSENT_VERSION`); o texto do responsável sobe para `2026-12-rascunho-4` (`GUARDIAN_TEXT_VERSION`).

- **Política de privacidade do cliente:** o cliente informa a URL (https) em Integração → Chaves → Política de privacidade (`api.tenant.privacy_url`, migration 0269). Sem ela, a verificação de idade e o pedido de autorização do responsável ficam desligados (503, decisão do Wagner em 05/12/2026, #1113): o widget não oferece a verificação e o painel avisa o que falta.
- **Frase do documento:** "Se preferir, verifique só com um documento" só aparece quando o caminho só por documento está ligado (`DIDIT_DOCUMENT_WORKFLOW_ID`, #1842).

## Conferir na conta da Didit (antes de produção)

O texto afirma duas coisas que dependem da configuração da conta. Confira no console da Didit e anote aqui a data e quem conferiu:

| Item | O que conferir | Conferido em | Por |
| --- | --- | --- | --- |
| Região | A aplicação (e os workflows `DIDIT_WORKFLOW_ID` e `DIDIT_DOCUMENT_WORKFLOW_ID`) está na região da União Europeia. | pendente | |
| Retenção | Imagens, documento e dados do rosto são apagados depois da decisão (a API ainda pede o `DELETE` da sessão); nenhum modelo ou template facial fica guardado; sem lista de rostos (face search) ligada. | pendente | |

| Treino | O uso dos dados para treinar modelos da Didit está desligado (vem ligado por padrão). | pendente | |
| Entidade | Com qual entidade da Didit a conta contrata (a S.L. espanhola ou a Didit Identity, Inc., de Delaware) e onde os dados ficam. | pendente | |

Se algum item não bater, o texto do aviso está errado: não ligue o módulo para clientes até corrigir a conta ou o texto (#1114, revisão do advogado).

## EUA e Canadá (#1857)

A verificação da Galaxie fica desligada para Perfil dos EUA e do Canadá (campo `galaxieAgeVerification` da ficha por país). Lá o cliente comprova a idade no próprio sistema e manda o resultado no token (`ageAssurance`). Religar é mudar a ficha em Ajustes → Conformidade → Ficha por país, sem deploy, e só com o aval jurídico.
