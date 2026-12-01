# ADR 0003 : Politique de branches : `main` protégée et branches de feature courtes

- **Date** : 2026-11-30
- **Statut** : Accepté
- **Décideurs** : rayan-ouer, Valtyyy, aludnier, skl1017

## Pourquoi un ADR

La politique de branches décide comment une feature arrive en production et qui peut en bloquer une autre. Deux modèles ont été proposés et discutés dans l'équipe. Cet ADR garde la trace de ce choix et de ses raisons.

## Contexte

- Équipe de 4 personnes, sans QA dédiée.
- La CI tourne sur chaque PR et déploie automatiquement à partir de `main`.
- Un environnement de staging existe pour tester avant la prod.

## Alternatives considérées

### A. Modèle de rywr : branche `dev` intermédiaire (rejeté)

Les features sont mergées dans une branche `dev`, puis `dev` est mergée en entier dans `main` pour la mise en prod.

**Ce qu'on a observé** : `dev` devient un goulot d'étranglement. Elle accumule toutes les features, donc une feature cassée bloque la mise en prod des autres. Comme on merge `dev` en entier dans `main`, on ne peut pas livrer une feature seule.

**Rejeté pour ce projet** : pour une petite équipe sans QA dédiée, c'est de la friction pour peu de gain. Le modèle reste pertinent pour des équipes qui ont une phase de recette commune avant chaque livraison.

**Ce qu'on garde** : le besoin de rywr de tester avant la prod est légitime. Le staging le couvre (voir Décision).

### B. Modèle de Valty : `main` protégée et branches courtes (retenu)

Décrit ci-dessous.

## Décision

L'équipe adopte le modèle de Valty :

- **`main` est protégée** (règle GitHub « Guard Main ») : PR obligatoire avec au moins une approbation, CI verte pour merger, ni suppression ni force-push. La CI déploie en prod au merge.
- **Les branches de feature sont courtes et partent de `main`.**
- **Le staging n'est pas une branche protégée.** C'est un environnement où chacun déploie sa branche pour tester.
- **Le test en staging est exigé avant le merge**, matérialisé par une case à cocher dans le template de PR.
- **Si deux features se télescopent**, on rebase sur `main` avant de merger.
- **Si le staging est partagé entre plusieurs branches**, on prévient dans le chat avant de déployer dessus, sinon les tests se marchent dessus.

## Conséquences acceptées

**Positives**

- Chaque feature est livrée seule, dès qu'elle est prête ; une feature cassée ne bloque pas les autres.
- `main` reste toujours déployable, puisque rien n'y entre sans CI verte et test en staging.
- Moins de branches longues, donc moins de gros conflits.

**Négatives (assumées)**

- Le staging partagé est une ressource en concurrence : il dépend d'une discipline de communication dans le chat. Convention : une seule branche à la fois sur le staging. Avant de déployer, on vérifie le dernier message du canal et on annonce `🚧 staging : <branche> (<prénom>), jusqu'à <heure>`. Quand on a fini, on libère avec `✅ staging libre`. Un staging annoncé mais oublié plus de 2 h au-delà de l'heure prévue peut être repris, en le signalant dans le chat.
- La case « testé en staging » est déclarative : rien ne vérifie automatiquement que le test a été fait.
- Tout merge part en prod : une erreur qui passe la CI et le staging arrive directement aux utilisateurs. Procédure de rollback : on annule la PR fautive avec le bouton « Revert » de GitHub, ce qui crée une PR de revert. Elle suit le circuit normal (CI verte, une approbation) et son merge redéploie la version précédente. On corrige ensuite sur une nouvelle branche, sans jamais pousser de correctif directement sur `main`. Celui qui constate le problème prévient dans le chat avant de lancer le revert.
- Rebaser régulièrement sur `main` demande un peu de rigueur à chacun.
