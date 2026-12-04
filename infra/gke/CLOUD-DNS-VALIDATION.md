# DEV déployé : Cloud DNS et 0–3 — 4 décembre 2026

Ce rapport remplace les conclusions pré-déploiement, conservées comme historique.
[Procédure actuelle](MIGRATION.md).

DEV vérifié en lecture seule : foundation conforme, deux pools system e2-small
et github-runners e2-standard-2, workers min=1/max=2. CSI/cache DNS désactivés,
ARC sur Small, DNS une réplique. Les tests 36s/37s et le scale-down 2→1 sont
rapportés par l'opérateur et n'ont pas été relancés. PROD reste supprimé,
ses states vides ; aucune reconstruction, application ou fusion n'a eu lieu.

## Code préparé

- Cloud DNS CLUSTER_SCOPE et API DNS, sans changement de domaine cluster.local,
  de visibilité VPC, de sécurité ou de ressources réseau existantes.
- node_version facultatif pour une migration séquentielle des nœuds par une
  version compatible réellement plus récente ; aucune recréation de cluster.
- Adoption de spec.replicas uniquement sur kube-dns et kube-dns-autoscaler,
  conservés à 1 par défaut, avec prevent_destroy. La confirmation séparée
  cloud_dns_nodes_verified est obligatoire pour retire_kube_dns=true.
- Workers total 0–3 et ARC minRunners=0/maxRunners=3. La protection de capacité
  reste active : aucun passage à zéro n'est encore qualifié.
- Controller 25m/64Mi et listener 10m/32Mi, limites, collecte ARC 60s, GMP,
  kube-state-metrics, logs, IAM/WIF et workflows conservés. Aucun agent GKE patché.

## Marge réelle : qualification toujours refusée

Small : 940m CPU et 1 390 948Ki = **1 358,35Mi allocatables**. Requests sur Small
rapportées : 793m/1 358 039 936 octets = 1 295,13Mi. Event Exporter encore sur
Standard ajoute 3m/100Mi : budget complet **796m/1 395,13Mi**, déjà trop grand.

Cloud DNS, après retrait effectif des deux Deployments : −130m/−125Mi, soit
**666m/1 270,13Mi**, marge stable **274m/88,22Mi**. Le rollout Event Exporter
(+3m/100Mi) donne **669m/1 370,13Mi**, déficit mémoire **11,78Mi**. Le rollout
controller (+25m/64Mi) ne laisse que 24,22Mi. Les requests ne plafonnent pas la
consommation : Cloud DNS seul ne garantit donc pas la stabilité sur Small.

Les options supportées étudiées précédemment restent contraintes : VPA GMP
peut ajouter des pods et augmenter les requests ; logging DEFAULT est déjà
minimal ; anetd-xs cible ek, pas E2. Retirer logs/GMP/KSM ou forcer des requests
managées violerait le périmètre. Aucun Recreate destiné à masquer le déficit.
Le profil Medium temporaire reste conservé **jusqu'à qualification réelle** ;
aucun Medium n'est sélectionné dans les tfvars définitifs. Ne pas supprimer
prématurément le secours ou mettre la certification à true pour passer un plan.

## Migration et coût

Le changement de DNS du cluster ne migre pas ses nœuds. Une mise à niveau vers
la même version ne suffit pas. Migrer system puis workers, garder kube-dns,
vérifier résolution interne/GitHub/GHCR sur chaque nœud et un nouveau worker,
puis seulement retirer les deux anciennes répliques. Le Small unique peut
interrompre ARC pendant rotation : arrêter les jobs et conserver un worker.
[Procédure Google](https://docs.cloud.google.com/kubernetes-engine/docs/how-to/cloud-dns).

Cloud DNS : environ 3 zones DEV (0,60 USD/mois), 6 pour DEV+PROD (1,20 USD/mois),
plus 0,40 USD/million de requêtes au premier palier ; forwarding éventuel en plus.
GKE crée ses zones : aucune zone dupliquée dans Terraform. Le
[modèle détaillé](COSTS-2026-12-04.md) reste valable pour VM/GKE/NAT/logs/GMP/states.
Max=3 ne change pas le coût au repos ; le troisième worker ajoute ses heures,
disque et NAT. Aucun volume de requêtes ni facture future n'est garanti.
[Zones créées](https://docs.cloud.google.com/kubernetes-engine/docs/concepts/about-cloud-dns),
[prix DNS](https://cloud.google.com/dns/pricing).

## Plans et tests

Backends GCS réels, workspace default : foundation DEV sans changement ; GKE
DEV complet bloqué par protection de capacité ; ciblage DNS : une API à
adopter/activer et une mise à jour en place du cluster. Runners DEV : deux
adoptions de champs replicas et une mise à jour ARC max=3, aucune destruction.
Foundation PROD propose cinq créations ; GKE/runners PROD échouent faute de
VPC/cluster. Aucun plan PROD applicable complet ni déploiement n'est revendiqué.

Tests Terraform mockés : 5 GKE et 5 runners pour chacun des deux environnements
(20 exécutions), couvrant 0–3, refus du zéro prématuré, DNS cluster scope et
retrait des seuls champs replicas après confirmation. Lint/rendu Helm, validation
client Kubernetes, actionlint et tests Python foundation complètent les contrôles.
Les mocks ne qualifient ni Cloud DNS sur les nœuds actuels ni trois jobs réels.
GitNexus HCL UNKNOWN est complété par références, schémas et plans ; les
résultats all/compare sont contrôlés avant commit sans accepter partial/truncated.
