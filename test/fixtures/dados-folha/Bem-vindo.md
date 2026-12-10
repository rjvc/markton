# Bem-vindo ao Markton

Escreve à esquerda, lê à direita. Tudo é guardado automaticamente no servidor, como ficheiros `.md` normais que podes abrir com qualquer editor.

## O que funciona

- **Negrito**, *itálico*, ~~riscado~~ e `código em linha`
- Tabelas, listas de tarefas e ligações
- Fórmulas com KaTeX
- Diagramas com Mermaid
- Realce de sintaxe em blocos de código

### Lista de tarefas

- [x] Abrir o Markton pela primeira vez
- [ ] Criar o primeiro documento
- [ ] Configurar o backup da pasta de dados

### Tabela

| Formato | Como exportar |
| --- | --- |
| Markdown | Menu exportar, Markdown |
| HTML | Menu exportar, HTML |
| PDF | Menu exportar, PDF (usa a impressão do browser) |

### Fórmula

A energia em repouso é $E = mc^2$. Em bloco:

$$
\int_0^1 x^2\,dx = \frac{1}{3}
$$

### Diagrama

```mermaid
flowchart LR
  A[Escrever] --> B[Guardar]
  B --> C[Exportar]
```

### Código

```js
function saudar(nome) {
  return `Olá, ${nome}`;
}
```

> Atalhos: `Ctrl+S` guarda de imediato, `Ctrl+B` negrito, `Ctrl+I` itálico, `Ctrl+K` ligação, `Ctrl+P` abre uma nota pelo nome.

### Ligações entre notas

Escreve `[[` e escolhe uma nota da lista, por exemplo [[Bem-vindo]]. No painel **Sobre esta nota**, em **Referências**, vês as notas que apontam para a atual.

### Organizar

- **Pastas**: cria com o botão ao lado de *Novo documento*, ou escreve `Pasta/Nome` ao criar uma nota
- **Favoritos**: estrela ao lado do título
- **Imagens**: cola ou arrasta para o editor
- **Histórico de versões**, **ligações públicas** e **backup**: menu `⋯`

Quando já não precisares desta nota, apaga-a: não volta a aparecer.
